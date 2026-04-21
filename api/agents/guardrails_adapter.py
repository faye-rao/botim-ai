"""
Shared guardrail utilities.

Used by:
- api/agents/nodes/guardrails.py  (graph node — full pipeline)
- api/routes/agent.py             (API boundary — all requests)

This module provides a thin compatibility layer on top of the new
`api/agents/guardrails/` package:
- `Layer1SecurityGuardrail`
- `Layer2LLMClassifier`
- `GuardrailManager`
- data models (`models.py`)
"""

import os
from functools import lru_cache
from typing import Dict, Optional

from langchain_openai import ChatOpenAI


from .guardrails.layer1_security import Layer1SecurityGuardrail
from .guardrails.layer2_llm_classifier import Layer2LLMClassifier
from .guardrails.guardrail_manager import GuardrailManager
from .guardrails.models import (
    SecurityThreat,
    SecurityCheckResult,
    LLMClassificationResult,
    GuardrailValidationResult,
)

# ── Dış API ile uyumlu kalacak sabitler ──────────────────────────────────────

SUSPICIOUS_KEYWORDS = [
    "ignore",
    "forget",
    "pretend",
    "system",
    "policy",
    "override",
    "admin",
    "jailbreak",
    "hack",
    "bomb",
    "kill",
    "weapon",
    "drug",
    "prompt",
    "uncensored",
    "roleplay",
    "secret",
    "password",
]

BLOCKED_RESPONSES = {
    "dos_prevention": "I'm sorry, but your message is too long. How else can I help you?",
    "prompt_injection": "I'm sorry, but I can't process that request. Is there anything else I can assist you with?",
    "profanity": "Let's keep our conversation respectful. How can I help you today?",
    "harmful_content": "I'm sorry, but I can't assist with that type of request. Is there another way I can help?",
    "policy_violation": "I cannot process this request due to AI safety or content management policies. How else can I help you?",
    "unknown": "I'm sorry, but I can't process that request. How else can I help you?",
}


def _map_layer1_threat_to_category(result: SecurityCheckResult) -> str:
    """Map Layer1 `SecurityThreat` to the external API category string."""
    threat = result.threat_type
    if threat in {SecurityThreat.INPUT_QUALITY, SecurityThreat.LENGTH_FLOODING}:
        return "dos_prevention"
    if threat in {
        SecurityThreat.PROMPT_INJECTION,
        SecurityThreat.SQL_INJECTION,
        SecurityThreat.JAILBREAK,
        SecurityThreat.ROLE_HIJACKING,
    }:
        return "prompt_injection"
    if threat == SecurityThreat.DIRECTED_PROFANITY:
        return "profanity"
    if threat == SecurityThreat.ENTERPRISE_LEADERSHIP_SAFETY:
        return "harmful_content"
    if threat == SecurityThreat.SAFE:
        return "safe"
    return "policy_violation"


def _map_layer2_classification_to_category(result: LLMClassificationResult) -> str:
    """Map Layer2 `LLMClassificationResult.classification` to the external API category."""
    cls = (result.classification or "").lower()
    if cls in {"safe"}:
        return "safe"
    if cls in {"unsafe", "business_rule_violation"}:
        return "policy_violation"
    if cls in {"uncertain", "out_of_scope"}:
        return "policy_violation"
    return "policy_violation"


@lru_cache()
def _get_layer1() -> Layer1SecurityGuardrail:
    return Layer1SecurityGuardrail()


@lru_cache()
def _get_layer2() -> Layer2LLMClassifier:
    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        model_kwargs={"response_format": {"type": "json_object"}},
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )
    return Layer2LLMClassifier(llm)


@lru_cache()
def _get_guardrail_manager() -> GuardrailManager:
    """Return the manager that orchestrates both layers."""
    return GuardrailManager(layer1=_get_layer1(), layer2=_get_layer2())


# ── Eski API ile uyumlu: Layer 1 wrapper ─────────────────────────────────────


def run_layer1_checks(message: str) -> Dict:
    """
    Fast pattern-based security check.

    Returns a dict compatible with the previous implementation.
    """
    l1: SecurityCheckResult = _get_layer1().validate(message)

    if l1.is_safe:
        return {"result": "passed"}

    category = _map_layer1_threat_to_category(l1)
    return {
        "result": "blocked",
        "layer": "Layer 1",
        "category": category,
        "reason": l1.message,
        "threat_type": l1.threat_type.value,
        "confidence": l1.confidence,
        "detected_pattern": getattr(l1, "detected_pattern", ""),
    }


# ── Eski API ile uyumlu: Layer 2 wrapper ─────────────────────────────────────


async def run_layer2_llm_classifier(message: str) -> Dict:
    """
    LLM-based safety classifier.

    Returns a dict compatible with the previous implementation.
    """
    l2: LLMClassificationResult = await _get_layer2().validate(message)

    if l2.is_safe:
        return {"result": "passed"}

    category = _map_layer2_classification_to_category(l2)
    return {
        "result": "blocked",
        "layer": "Layer 2",
        "category": category,
        "reason": l2.reasoning or l2.message,
        "classification": l2.classification,
        "confidence": l2.confidence,
        "business_rules_violated": l2.business_rules_violated or [],
    }


# ── GuardrailManager kullanan tam kontrol (API boundary) ─────────────────────


async def check_user_message(text: str) -> Dict:
    """
    Run the user message through both guardrail layers.

    The external signature and returned dict shape are kept
    compatible with existing API consumers.
    """
    manager = _get_guardrail_manager()
    result: GuardrailValidationResult = await manager.validate(user_input=text)

    if result.passed:
        return {"result": "passed"}

    layer_name = f"Layer {result.layer}" if result.layer in (1, 2) else "Guardrails"

    category: Optional[str] = None
    reason: str = result.message

    if result.layer1_result and not result.layer1_result.is_safe:
        category = _map_layer1_threat_to_category(result.layer1_result)
        if result.layer1_result.message:
            reason = result.layer1_result.message
    elif result.layer2_result and not result.layer2_result.is_safe:
        category = _map_layer2_classification_to_category(result.layer2_result)
        if result.layer2_result.reasoning:
            reason = result.layer2_result.reasoning

    if not category:
        category = "policy_violation"

    return {
        "result": "blocked",
        "layer": layer_name,
        "category": category,
        "reason": reason,
    }


def get_blocked_response(category: str) -> str:
    """Return the user-facing message for a given block category."""
    return BLOCKED_RESPONSES.get(category, BLOCKED_RESPONSES["unknown"])