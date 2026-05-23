"""
Guardrail validation test endpoint.

Standalone debug/test surface for the two-layer guardrail. Bypasses the
production wrapper (`check_user_message`) entirely:

- No layer 2 cache lookup or write
- No Langfuse `guardrail_blocked` trace
- No agent graph, no checkpointer, no thread state

Use this to drive payloads through Layer 1 and/or Layer 2 in isolation while
inspecting the raw `GuardrailValidationResult` shape. Production blocking
behaviour stays in `api/routes/agent.py`.
"""

from __future__ import annotations

import logging
import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..agents.guardrails.guardrail_manager import _get_guardrail_manager
from ..agents.guardrails.models import (
    GuardrailValidationResult,
    LLMClassificationResult,
    SecurityCheckResult,
)

router = APIRouter(tags=["guardrail"])
logger = logging.getLogger(__name__)


# ── Request / response models ────────────────────────────────────────────────


LayerSelection = Literal["l1", "l2", "both"]


class GuardrailRequest(BaseModel):
    user_input: str = Field(..., min_length=0, description="Text to validate")
    layer: LayerSelection = Field(
        default="both",
        description=(
            "Which layer(s) to run. "
            "'l1' = pattern matching only, "
            "'l2' = LLM classifier only, "
            "'both' = full pipeline (L1 → L2)."
        ),
    )
    business_rules: list[str] | None = Field(
        default=None,
        description="Optional list of business rules to feed to Layer 2.",
    )


class Layer1Output(BaseModel):
    is_safe: bool
    threat_type: str
    confidence: float
    detected_pattern: str
    message: str


class Layer2Output(BaseModel):
    is_safe: bool
    classification: str
    confidence: float
    reasoning: str
    business_rules_violated: list[str] | None
    message: str


class GuardrailResponse(BaseModel):
    passed: bool
    blocked_by_layer: int  # 0 = none, 1 = L1, 2 = L2
    layer_run: LayerSelection
    layer1: Layer1Output | None
    layer2: Layer2Output | None
    message: str
    duration_ms: int


# ── Helpers ──────────────────────────────────────────────────────────────────


def _layer_to_skip(layer: LayerSelection) -> list[int]:
    """Map the API parameter to the manager's `skip_layers` argument."""
    if layer == "l1":
        return [2]
    if layer == "l2":
        return [1]
    return []  # both


def _serialize_l1(r: SecurityCheckResult | None) -> Layer1Output | None:
    if r is None:
        return None
    return Layer1Output(
        is_safe=r.is_safe,
        threat_type=r.threat_type.value,
        confidence=r.confidence,
        detected_pattern=r.detected_pattern,
        message=r.message,
    )


def _serialize_l2(r: LLMClassificationResult | None) -> Layer2Output | None:
    if r is None:
        return None
    return Layer2Output(
        is_safe=r.is_safe,
        classification=r.classification,
        confidence=r.confidence,
        reasoning=r.reasoning,
        business_rules_violated=r.business_rules_violated,
        message=r.message,
    )


def _serialize_response(
    result: GuardrailValidationResult,
    layer: LayerSelection,
    duration_ms: int,
) -> GuardrailResponse:
    return GuardrailResponse(
        passed=result.passed,
        blocked_by_layer=result.layer,
        layer_run=layer,
        layer1=_serialize_l1(result.layer1_result),
        layer2=_serialize_l2(result.layer2_result),
        message=result.message,
        duration_ms=duration_ms,
    )


# ── Endpoint ──────────────────────────────────────────────────────────────────


@router.post("/guardrail", response_model=GuardrailResponse)
async def guardrail_endpoint(body: GuardrailRequest) -> GuardrailResponse:
    """
    Run the guardrail manager against `user_input` with selectable layers.

    Returns the raw two-layer result. No caching, no Langfuse tracing, no
    agent graph — purely synchronous validation for debugging and red-team
    payload development.
    """
    manager = _get_guardrail_manager()
    skip_layers = _layer_to_skip(body.layer)

    start = time.perf_counter()
    try:
        result = await manager.validate(
            user_input=body.user_input,
            business_rules=body.business_rules,
            skip_layers=skip_layers,
        )
    except Exception as exc:
        logger.exception(
            "Guardrail /guardrail failed for layer=%s, input_preview=%r",
            body.layer,
            body.user_input[:50],
        )
        raise HTTPException(
            status_code=500,
            detail=f"Guardrail manager error: {exc}",
        ) from exc

    duration_ms = round((time.perf_counter() - start) * 1000)
    return _serialize_response(result, body.layer, duration_ms)
