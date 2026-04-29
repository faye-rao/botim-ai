"""
GRAS — Guardrail Review & Analysis System routes.

Offline review console. Does NOT participate in runtime guardrail decisions.
Public contract is defined in `api/gras/schemas.py` and consumed by
`web/lib/gras.ts`.
"""

from __future__ import annotations

import logging
import os

from fastapi import APIRouter, HTTPException, Query

from ..gras import store
from ..gras.langfuse_adapter import (
    aggregate_alerts_from_langfuse,
    get_alert_detail_from_langfuse,
    list_alerts_from_langfuse,
)
from ..gras.schemas import (
    AlertAggregateResponse,
    AlertDetail,
    AlertListResponse,
    AlertSummary,
    Category,
    Layer,
    ReviewDecision,
    ReviewRequest,
    ReviewStatus,
    RuleBase,
    RuleCreateRequest,
    RuleDetailResponse,
    RuleListItem,
    RuleStatus,
    RuleUpdateRequest,
    StatsResponse,
)
from ..gras.store import AlertNotFoundError, AlreadyReviewedError

router = APIRouter(prefix="/gras", tags=["gras"])
logger = logging.getLogger(__name__)


# ── Rules ─────────────────────────────────────────────────────────────────────


@router.get("/rules", response_model=list[RuleListItem])
async def list_rules(
    category: Category | None = Query(default=None),
    layer: Layer | None = Query(default=None),
    status: RuleStatus | None = Query(default=None),
    search: str | None = Query(default=None),
) -> list[RuleListItem]:
    return store.list_rules(
        category=category, layer=layer, status=status, search=search
    )


@router.post("/rules", response_model=RuleBase, status_code=201)
async def create_rule(body: RuleCreateRequest) -> RuleBase:
    return store.create_rule(body.model_dump())


@router.put("/rules/{rule_id}", response_model=RuleBase)
async def update_rule(rule_id: str, body: RuleUpdateRequest) -> RuleBase:
    updated = store.update_rule(rule_id, body.model_dump(exclude_none=True))
    if not updated:
        raise HTTPException(status_code=404, detail="Rule not found")
    return updated


@router.get("/rules/{rule_id}", response_model=RuleDetailResponse)
async def get_rule(rule_id: str) -> RuleDetailResponse:
    rule = store.get_rule(rule_id)
    if not rule:
        raise HTTPException(status_code=404, detail="Rule not found")
    return RuleDetailResponse(
        rule=rule, recent_alerts=store.list_recent_alerts_for_rule(rule_id, limit=50)
    )


# ── Alerts ────────────────────────────────────────────────────────────────────


@router.get("/alerts", response_model=AlertListResponse)
async def list_alerts(
    rule_id: str | None = Query(default=None),
    session_id: str | None = Query(default=None),
    user_id: str | None = Query(default=None),
    category: Category | None = Query(default=None),
    layer: Layer | None = Query(default=None),
    review_status: ReviewStatus | None = Query(default=None),
    review_decision: ReviewDecision | None = Query(default=None),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    sort: str = Query(default="created_at_desc"),
) -> AlertListResponse:
    # Try Langfuse first for real blocked-trace data
    lf_result = list_alerts_from_langfuse(
        session_id=session_id,
        user_id=user_id,
        category=category,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
    )
    if lf_result is not None:
        return lf_result

    # Fallback to in-memory seed data
    return store.list_alerts_filtered(
        rule_id=rule_id,
        session_id=session_id,
        user_id=user_id,
        category=category,
        layer=layer,
        review_status=review_status,
        review_decision=review_decision,
        date_from=date_from,
        date_to=date_to,
        page=page,
        page_size=page_size,
        sort=sort,
    )


@router.get("/alerts/aggregate", response_model=AlertAggregateResponse)
async def aggregate_alerts(
    rule_id: str | None = Query(default=None),
    session_id: str | None = Query(default=None),
    user_id: str | None = Query(default=None),
    category: Category | None = Query(default=None),
    layer: Layer | None = Query(default=None),
    review_status: ReviewStatus | None = Query(default=None),
    review_decision: ReviewDecision | None = Query(default=None),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
) -> AlertAggregateResponse:
    # Try Langfuse first for real blocked-trace data
    lf_result = aggregate_alerts_from_langfuse(
        session_id=session_id,
        user_id=user_id,
        category=category,
        date_from=date_from,
        date_to=date_to,
    )
    if lf_result is not None:
        return lf_result

    # Fallback to in-memory seed data
    return store.aggregate_alerts(
        rule_id=rule_id,
        session_id=session_id,
        user_id=user_id,
        category=category,
        layer=layer,
        review_status=review_status,
        review_decision=review_decision,
        date_from=date_from,
        date_to=date_to,
    )


@router.get("/alerts/{alert_id}", response_model=AlertDetail)
async def get_alert(alert_id: str) -> AlertDetail:
    # Try Langfuse first
    lf_detail = get_alert_detail_from_langfuse(alert_id)
    if lf_detail is not None:
        return lf_detail

    # Fallback to seed store
    detail = store.get_alert_detail(alert_id)
    if not detail:
        raise HTTPException(status_code=404, detail="Alert not found")
    return detail


@router.post("/alerts/{alert_id}/review", response_model=AlertSummary)
async def submit_review(alert_id: str, body: ReviewRequest) -> AlertSummary:
    reviewer_email = os.getenv("REVIEWER_EMAIL", "reviewer@example.com")
    try:
        return store.submit_review(
            alert_id=alert_id,
            decision=body.decision,
            comment=body.comment,
            reviewer_email=reviewer_email,
        )
    except AlertNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Alert not found") from exc
    except AlreadyReviewedError as exc:
        raise HTTPException(status_code=409, detail="Alert already reviewed") from exc


# ── Stats ─────────────────────────────────────────────────────────────────────


@router.get("/stats", response_model=StatsResponse)
async def get_stats() -> StatsResponse:
    pending, reviewed_today = store.get_stats()
    return StatsResponse(pending=pending, reviewed_today=reviewed_today)


# ── Seed convenience (admin) ──────────────────────────────────────────────────


@router.post("/admin/seed")
async def seed_endpoint() -> dict:
    """
    Re-populate the in-memory store from the bundled seed.

    Convenient for the demo flow — equivalent to running
    `python -m api.gras.seed` against a running API.
    """
    from ..gras.seed import populate

    counters = populate()
    return {"status": "ok", **counters}
