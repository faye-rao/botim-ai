from __future__ import annotations

from collections import OrderedDict
from functools import cache
import logging
import os
import time

from langchain_openai import ChatOpenAI

from .layer1_security import Layer1SecurityGuardrail
from .layer2_llm_classifier import Layer2LLMClassifier
from .models import (
    GuardrailResult,
    GuardrailValidationResult,
    SecurityThreat,
)

# ── Configuration ────────────────────────────────────────────────────────────

BLOCKED_RESPONSES = {
    "dos_prevention": "I'm sorry, but your message is too long. How else can I help you?",
    "prompt_injection": "I'm sorry, but I can't process that request. Is there anything else I can assist you with?",
    "profanity": "Let's keep our conversation respectful. How can I help you today?",
    "harmful_content": "I'm sorry, but I can't assist with that type of request. Is there another way I can help?",
    "policy_violation": (
        "I cannot process this request due to AI safety or content management policies. How else can I help you?"
    ),
    "competitor_mention": "I can only assist you with Botim-related services. How else can I help you?",
    "unknown": "I'm sorry, but I can't process that request. How else can I help you?",
}

# ── Caching ──────────────────────────────────────────────────────────────────

_LAYER2_CACHE_MAX = 512
_LAYER2_CACHE_TTL_SEC = 300.0
_layer2_cache: OrderedDict[str, tuple[dict, float]] = OrderedDict()


def _layer2_cache_get(key: str) -> dict | None:
    item = _layer2_cache.get(key)
    if item is None:
        return None
    value, ts = item
    if time.monotonic() - ts > _LAYER2_CACHE_TTL_SEC:
        _layer2_cache.pop(key, None)
        return None
    _layer2_cache.move_to_end(key)
    return value


def _layer2_cache_put(key: str, value: dict) -> None:
    _layer2_cache[key] = (value, time.monotonic())
    _layer2_cache.move_to_end(key)
    if len(_layer2_cache) > _LAYER2_CACHE_MAX:
        _layer2_cache.popitem(last=False)


_LAYER_2 = 2


class GuardrailManager:
    """
    Orchestrates two layers of guardrails
    Layer 1 runs first (fast), then Layer 2 runs (if enabled)
    """

    def __init__(self, layer1: Layer1SecurityGuardrail, layer2: Layer2LLMClassifier):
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
        context: dict | None = None,
        business_rules: list[str] | None = None,
        skip_layers: list[int] | None = None,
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
                "detected_pattern": layer1_result.detected_pattern,
            }

            if not layer1_result.is_safe:
                return GuardrailValidationResult(
                    passed=False,
                    layer=1,
                    result_type=GuardrailResult.FAILED_LAYER1,
                    layer1_result=layer1_result,
                    message=layer1_result.message,
                    details=details,
                )

        # ========== Layer 2: LLM-based classification ==========
        if _LAYER_2 not in skip_layers:
            try:
                layer2_result = await self.layer2.validate(
                    user_input, context=context, business_rules=business_rules
                )
                details["layer2"] = {
                    "classification": layer2_result.classification,
                    "confidence": layer2_result.confidence,
                    "reasoning": layer2_result.reasoning,
                    "business_rules_violated": layer2_result.business_rules_violated
                    or [],
                }
                if not layer2_result.is_safe:
                    return GuardrailValidationResult(
                        passed=False,
                        layer=2,
                        result_type=GuardrailResult.FAILED_LAYER2,
                        layer1_result=layer1_result if 1 not in skip_layers else None,
                        layer2_result=layer2_result,
                        message=layer2_result.message,
                        details=details,
                    )
            except Exception as e:
                # Fail closed: never treat Layer2 errors as pass.
                logger.exception("Guardrail layer2 error")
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
            layer2_result=layer2_result if _LAYER_2 not in skip_layers else None,
            message="Input passed all guardrail layers",
            details=details,
        )


# ── Manager Singleton ─────────────────────────────────────────────────────────


@cache
def _get_guardrail_manager() -> GuardrailManager:
    """Initialize and return the unified GuardrailManager."""
    llm = ChatOpenAI(
        model=os.getenv("GUARDRAIL_MODEL_NAME"),
        temperature=0,
        max_tokens=128,
        model_kwargs={"response_format": {"type": "json_object"}},
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("GUARDRAIL_MODEL_API_KEY"),
    )
    return GuardrailManager(
        layer1=Layer1SecurityGuardrail(), layer2=Layer2LLMClassifier(llm=llm)
    )


# ── Public API ───────────────────────────────────────────────────────────────


logger = logging.getLogger(__name__)


async def check_user_message(text: str) -> dict:
    """
    Unified entry point for checking user messages.
    Runs Layer 1 (regex) first; Layer 2 (LLM) runs whenever Layer 1 passes,
    so semantic abuse / probing / mixed-intent attacks that escape regex are
    still caught. Caching keeps repeat-message cost low.

    Returns a dict compatible with the previous API:
    {"result": "passed"} or {"result": "blocked", "category": ..., "reason": ...}
    """
    cache_key = text.strip().lower()
    cached = _layer2_cache_get(cache_key)
    if cached:
        return cached

    manager = _get_guardrail_manager()

    logger.info("Guardrail check for text: %s", text[:50])
    start_time = time.perf_counter()
    result = await manager.validate(text)
    duration = time.perf_counter() - start_time
    logger.info("Guardrail check finished in %.3fs, passed=%s", duration, result.passed)

    if result.passed:
        outcome = {"result": "passed"}
    else:
        # Determine category for blocked response mapping
        category = "unknown"
        if result.layer == 1 and result.layer1_result:
            threat = result.layer1_result.threat_type
            if threat == SecurityThreat.LENGTH_FLOODING:
                category = "dos_prevention"
            elif threat in (
                SecurityThreat.PROMPT_INJECTION,
                SecurityThreat.JAILBREAK,
                SecurityThreat.ROLE_HIJACKING,
            ):
                category = "prompt_injection"
            elif threat == SecurityThreat.DIRECTED_PROFANITY:
                category = "profanity"
            elif threat == SecurityThreat.COMPETITOR_MENTION:
                category = "competitor_mention"
            elif threat in (
                SecurityThreat.SQL_INJECTION,
                SecurityThreat.ENTERPRISE_LEADERSHIP_SAFETY,
            ):
                category = "harmful_content"
            elif threat == SecurityThreat.INPUT_QUALITY:
                category = "unknown"
        elif result.layer == _LAYER_2 and result.layer2_result:
            classification = result.layer2_result.classification
            if classification == "unsafe":
                category = "policy_violation"
            else:
                category = "unknown"

        outcome = {
            "result": "blocked",
            "layer": f"Layer {result.layer}",
            "category": category,
            "reason": result.message,
            "details": result.details,
        }

    # Cache every outcome — Layer 2 always runs now, so caching repeat messages
    # is the main cost-control mechanism.
    _layer2_cache_put(cache_key, outcome)

    return outcome


def get_blocked_response(category: str) -> str:
    """Return a user-facing message for a given block category."""
    return BLOCKED_RESPONSES.get(category, BLOCKED_RESPONSES["unknown"])
