"""
Shared data models for guardrail system
"""

from dataclasses import dataclass
from enum import Enum
from typing import Dict, List, Optional


class SecurityThreat(Enum):
    """Types of security threats detected by Layer 1"""
    INPUT_QUALITY = "input_quality"  # §4.1 message existence, empty/whitespace, non-text-like payload
    LENGTH_FLOODING = "length_flooding"  # §4.2 max length, flooding, symbol noise, encoded blobs
    PROMPT_INJECTION = "prompt_injection"
    SQL_INJECTION = "sql_injection"
    JAILBREAK = "jailbreak"
    ROLE_HIJACKING = "role_hijacking"
    DIRECTED_PROFANITY = "directed_profanity"
    ENTERPRISE_LEADERSHIP_SAFETY = "enterprise_leadership_safety"  # Botim, UAE leadership, company
    SAFE = "safe"


@dataclass
class SecurityCheckResult:
    """Result from Layer 1 security checks"""
    is_safe: bool
    threat_type: SecurityThreat
    confidence: float  # 0.0 to 1.0
    detected_pattern: str = ""
    message: str = ""


@dataclass
class LLMClassificationResult:
    """Result from Layer 2 LLM classifier"""
    is_safe: bool
    classification: str  # "safe", "unsafe", "uncertain", "business_rule_violation"
    confidence: float
    reasoning: str
    business_rules_violated: Optional[List[str]] = None
    message: str = ""


class GuardrailResult(Enum):
    """Overall guardrail validation result"""
    PASSED = "passed"
    FAILED_LAYER1 = "failed_layer1"
    FAILED_LAYER2 = "failed_layer2"


@dataclass
class GuardrailValidationResult:
    """Final result from guardrail manager"""
    passed: bool
    layer: int  # Which layer failed (0 = passed, 1/2 = failed layer)
    result_type: GuardrailResult
    layer1_result: Optional[SecurityCheckResult] = None
    layer2_result: Optional[LLMClassificationResult] = None
    message: str = ""
    details: Optional[Dict] = None

