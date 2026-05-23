"""
Langfuse Traces Router — fetch guardrail-blocked traces from Langfuse.

Provides paginated, filterable access to traces tagged with ``guardrail_blocked``
so the admin dashboard can display blocked interactions without querying Langfuse
directly from the frontend.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..tracing.langfuse_setup import _langfuse_available

router = APIRouter(prefix="/langfuse", tags=["langfuse"])
logger = logging.getLogger(__name__)


# ── Response models ───────────────────────────────────────────────────────────


class BlockedTraceItem(BaseModel):
    """Single blocked-trace row returned to the client."""

    trace_id: str
    name: str | None = None
    user_id: str | None = None
    session_id: str | None = None
    tags: list[str] = Field(default_factory=list)
    category: str | None = None
    user_input: str | None = None
    blocked_response: str | None = None
    details: dict[str, Any] | None = None
    timestamp: str | None = None
    latency: float | None = None


class BlockedTracesResponse(BaseModel):
    """Paginated list of blocked traces."""

    items: list[BlockedTraceItem]
    total: int
    page: int
    limit: int
    total_pages: int


# ── Helpers ───────────────────────────────────────────────────────────────────


def _get_langfuse_client():
    """Lazily import and return a Langfuse client."""
    if not _langfuse_available:
        return None
    from langfuse import Langfuse

    return Langfuse()


def _trace_to_item(trace: Any) -> BlockedTraceItem:
    """Map a Langfuse ``TraceWithDetails`` object to our response model."""
    input_data = trace.input or {}
    output_data = trace.output or {}
    metadata = trace.metadata or {}

    return BlockedTraceItem(
        trace_id=trace.id,
        name=trace.name,
        user_id=trace.user_id,
        session_id=trace.session_id,
        tags=trace.tags or [],
        category=metadata.get("category") or output_data.get("category"),
        user_input=input_data.get("input"),
        blocked_response=output_data.get("output"),
        details=output_data.get("details"),
        timestamp=trace.timestamp.isoformat() if trace.timestamp else None,
        latency=trace.latency,
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────


@router.get(
    "/blocked-traces",
    response_model=BlockedTracesResponse,
    summary="List guardrail-blocked traces from Langfuse",
)
async def list_blocked_traces(
    page: int = Query(1, ge=1, description="Page number (1-indexed)"),
    limit: int = Query(20, ge=1, le=100, description="Items per page"),
    user_id: str | None = Query(None, description="Filter by user ID"),
    session_id: str | None = Query(None, description="Filter by session ID"),
    category: str | None = Query(None, description="Filter by guardrail category"),
    from_timestamp: datetime | None = Query(
        None, description="Start of time range (ISO 8601)"
    ),
    to_timestamp: datetime | None = Query(
        None, description="End of time range (ISO 8601)"
    ),
):
    """
    Fetch traces tagged with ``guardrail_blocked`` from Langfuse.

    Supports filtering by user, session, category, and date range.
    """
    client = _get_langfuse_client()
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="Langfuse is not configured. Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.",
        )

    try:
        # Build tag list — always include the base tag
        tags = ["guardrail_blocked"]
        if category:
            tags.append(category)

        result = client.api.trace.list(
            tags=tags,
            page=page,
            limit=limit,
            user_id=user_id,
            session_id=session_id,
            from_timestamp=from_timestamp,
            to_timestamp=to_timestamp,
            order_by="timestamp.DESC",
        )

        meta = result.meta
        items = [_trace_to_item(t) for t in (result.data or [])]

        return BlockedTracesResponse(
            items=items,
            total=meta.total_items,
            page=meta.page,
            limit=meta.limit,
            total_pages=meta.total_pages,
        )
    except Exception as exc:
        logger.exception("Failed to fetch blocked traces from Langfuse")
        raise HTTPException(
            status_code=502, detail=f"Langfuse query failed: {exc}"
        ) from exc


@router.get(
    "/blocked-traces/{trace_id}",
    response_model=BlockedTraceItem,
    summary="Get a single blocked trace by ID",
)
async def get_blocked_trace(trace_id: str):
    """Fetch a single trace by its Langfuse trace ID."""
    client = _get_langfuse_client()
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="Langfuse is not configured. Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.",
        )

    try:
        trace = client.api.trace.get(trace_id)
    except Exception as exc:
        logger.exception("Failed to fetch trace %s from Langfuse", trace_id)
        raise HTTPException(
            status_code=502, detail=f"Langfuse query failed: {exc}"
        ) from exc

    if trace is None:
        raise HTTPException(status_code=404, detail="Trace not found")

    return _trace_to_item(trace)
