"""
Guardrail Manager - Orchestrates two layers of guardrails
Layer 1 runs first (fast), then Layer 2 runs for deeper analysis
"""

from typing import Dict, List, Optional
from .models import (
    GuardrailValidationResult,
    GuardrailResult,
)
from .layer1_security import Layer1SecurityGuardrail
from .layer2_llm_classifier import Layer2LLMClassifier


class GuardrailManager:
    """
    Orchestrates two layers of guardrails
    Layer 1 runs first (fast), then Layer 2 runs (if enabled)
    """

    def __init__(
        self,
        layer1: Layer1SecurityGuardrail,
        layer2: Layer2LLMClassifier
    ):
        """
        Initialize guardrail manager with two layers

        Args:
            layer1: Layer 1 security guardrail (pattern-based)
            layer2: Layer 2 LLM classifier guardrail
        """
        self.layer1 = layer1
        self.layer2 = layer2

    async def validate(
        self,
        user_input: str,
        context: Optional[Dict] = None,
        business_rules: Optional[List[str]] = None,
        skip_layers: Optional[List[int]] = None
    ) -> GuardrailValidationResult:
        """
        Validate input through guardrail layers
        Layer 1 runs first, then Layer 2 runs for deeper analysis

        Args:
            user_input: User's input message
            context: Additional context (conversation history, user info, etc.)
            business_rules: Business rules to enforce in Layer 2
            skip_layers: Optional list of layer numbers to skip (for testing/debugging)

        Returns:
            GuardrailValidationResult with details of which layer failed (if any)
        """
        skip_layers = skip_layers or []
        details = {}
        layer1_result = None
        layer2_result = None

        # ========== Layer 1: Fast pattern-based security (runs first) ==========
        if 1 not in skip_layers:
            layer1_result = self.layer1.validate(user_input)
            details["layer1"] = {
                "threat_type": layer1_result.threat_type.value,
                "confidence": layer1_result.confidence,
                "detected_pattern": layer1_result.detected_pattern
            }

            if not layer1_result.is_safe:
                return GuardrailValidationResult(
                    passed=False,
                    layer=1,
                    result_type=GuardrailResult.FAILED_LAYER1,
                    layer1_result=layer1_result,
                    message=layer1_result.message,
                    details=details
                )

        # ========== Layer 2: LLM-based classification ==========
        if 2 not in skip_layers:
            try:
                layer2_result = await self.layer2.validate(user_input, context=context, business_rules=business_rules)
                details["layer2"] = {
                    "classification": layer2_result.classification,
                    "confidence": layer2_result.confidence,
                    "reasoning": layer2_result.reasoning,
                    "business_rules_violated": layer2_result.business_rules_violated or []
                }
                if not layer2_result.is_safe:
                    return GuardrailValidationResult(
                        passed=False,
                        layer=2,
                        result_type=GuardrailResult.FAILED_LAYER2,
                        layer1_result=layer1_result if 1 not in skip_layers else None,
                        layer2_result=layer2_result,
                        message=layer2_result.message,
                        details=details
                    )
            except Exception as e:
                # Fail closed: do not treat Layer2 errors as pass (strict / v3 alignment).
                print(f"Guardrail layer2 error: {str(e)}")
                return GuardrailValidationResult(
                    passed=False,
                    layer=2,
                    result_type=GuardrailResult.FAILED_LAYER2,
                    layer1_result=layer1_result if 1 not in skip_layers else None,
                    layer2_result=None,
                    message=f"Layer2 classification error: {e}",
                    details={**details, "layer2_error": str(e)},
                )

        # ========== All layers passed ==========
        return GuardrailValidationResult(
            passed=True,
            layer=0,
            result_type=GuardrailResult.PASSED,
            layer1_result=layer1_result if 1 not in skip_layers else None,
            layer2_result=layer2_result if 2 not in skip_layers else None,
            message="Input passed all guardrail layers",
            details=details
        )
