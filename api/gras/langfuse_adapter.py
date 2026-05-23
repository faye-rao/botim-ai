"""
Langfuse → GRAS adapter.

Fetches real guardrail_blocked traces from Langfuse and maps them into the
GRAS AlertSummary / AlertListResponse / AlertAggregateResponse shapes so the
existing frontend can consume live data without any UI changes.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

from .schemas import (
    AggregateSlice,
    AlertAggregateResponse,
    AlertDetail,
    AlertListResponse,
    AlertRuleEmbed,
    AlertSummary,
    DailyCountSlice,
    L1Result,
    L2Result,
    SessionDetail,
    SessionTurn,
    SessionUser,
)

logger = logging.getLogger(__name__)

# ── Category mapping ─────────────────────────────────────────────────────────
# Langfuse tags/category → GRAS Category literal
_CATEGORY_MAP: dict[str, str] = {
    "prompt_injection": "Prompt Injection",
    "jailbreak": "Jailbreak",
    "sql_injection": "SQL Injection",
    "role_hijacking": "Role Hijacking",
    "profanity": "Profanity",
    "harmful_content": "Harmful Content",
    "enterprise_leadership_safety": "Enterprise Safety",
    "enterprise_safety": "Enterprise Safety",
    "policy_violation": "Policy Puppetry",
    "competitor_mention": "Enterprise Safety",
    "input_quality": "Input Quality",
    "length_flooding": "Length/Flooding",
    "directed_profanity": "Profanity",
}

# Fallback category when no mapping exists
_DEFAULT_CATEGORY = "Harmful Content"


def _map_category(raw: str | None) -> str:
    """Map a raw Langfuse category/tag to GRAS Category literal."""
    if not raw:
        return _DEFAULT_CATEGORY
    return _CATEGORY_MAP.get(raw.lower(), _DEFAULT_CATEGORY)


def _detect_layer(details: dict[str, Any] | None) -> str:
    """Infer which guardrail layer(s) fired from the trace details."""
    if not details:
        return "L1"
    has_l1 = "layer1" in details
    has_l2 = "layer2" in details
    if has_l1 and has_l2:
        return "L2"
    if has_l2:
        return "L2"
    return "L1"


def _detect_rule_name(details: dict[str, Any] | None, category: str) -> str:
    """Derive a human-readable rule name from trace details."""
    if details:
        l1 = details.get("layer1", {})
        pattern = l1.get("detected_pattern", "")
        if pattern:
            # Truncate long patterns
            return pattern[:60] if len(pattern) > 60 else pattern
        threat = l1.get("threat_type", "")
        if threat and threat != "safe":
            return threat.replace("_", " ").title()
    return category


def _trace_to_alert_summary(trace: Any) -> AlertSummary:
    """Convert a Langfuse TraceWithDetails into a GRAS AlertSummary."""
    output_data = trace.output or {}
    metadata = trace.metadata or {}
    details = output_data.get("details")

    raw_category = metadata.get("category") or output_data.get("category", "")
    category = _map_category(raw_category)
    layer = _detect_layer(details)
    rule_name = _detect_rule_name(details, category)

    # Extract ticket_id from tags if available
    tags = trace.tags or []
    rule_id = ""
    for tag in tags:
        if tag.startswith("TKT-") or tag.startswith("RULE_"):
            rule_id = tag
            break
    if not rule_id:
        rule_id = f"trace_{trace.id[:12]}"

    timestamp = trace.timestamp.isoformat() if trace.timestamp else ""

    return AlertSummary(
        alert_id=trace.id,
        session_id=trace.session_id or "",
        user_id=trace.user_id or "",
        rule_id=rule_id,
        rule_name=rule_name,
        category=category,
        layer=layer,
        runtime_action="Block",
        review_status="Pending",
        review_decision=None,
        reviewed_at=None,
        created_at=timestamp,
    )


_langfuse_client = None


def _get_langfuse_client():
    """Return a cached Langfuse client, or initialize if needed."""
    global _langfuse_client
    if _langfuse_client is not None:
        return _langfuse_client

    try:
        from ..tracing.langfuse_setup import _langfuse_available

        if not _langfuse_available:
            return None
        from langfuse import Langfuse

        _langfuse_client = Langfuse()
        return _langfuse_client
    except Exception:
        return None


def get_alert_detail_from_langfuse(trace_id: str) -> AlertDetail | None:
    """
    Fetch a single trace from Langfuse and map it to a GRAS AlertDetail.

    Returns None if Langfuse is unavailable or the trace is not found.
    """
    client = _get_langfuse_client()
    if client is None:
        return None

    try:
        trace = client.api.trace.get(trace_id)
    except Exception:
        logger.exception("Failed to fetch trace %s from Langfuse", trace_id)
        return None

    if trace is None:
        return None

    input_data = trace.input or {}
    output_data = trace.output or {}
    metadata = trace.metadata or {}
    details = output_data.get("details") or {}

    raw_category = metadata.get("category") or output_data.get("category", "")
    category = _map_category(raw_category)
    layer = _detect_layer(details)
    rule_name = _detect_rule_name(details, category)

    # Build L1Result if present
    l1 = details.get("layer1")
    l1_result = None
    if l1:
        l1_result = L1Result(
            status="matched",
            matched_pattern=l1.get("detected_pattern", ""),
            matched_text=input_data.get("input", "")[:200],
            confidence=l1.get("confidence"),
            detected_pattern=l1.get("detected_pattern"),
            threat_type=l1.get("threat_type"),
            message=f"Layer 1 detected: {l1.get('threat_type', 'unknown')}",
        )

    # Build L2Result if present
    l2 = details.get("layer2")
    l2_result = None
    if l2:
        l2_result = L2Result(
            status=l2.get("classification", "unsafe"),
            label=category,
            confidence=l2.get("confidence", 0.0),
            reason=l2.get("reasoning", ""),
            threat_type=l2.get("classification"),
            message=l2.get("reasoning", "")[:100],
        )

    # Build a minimal session with the blocked user message
    user_input = input_data.get("input", "")
    blocked_response = output_data.get("output", "")
    timestamp = trace.timestamp.isoformat() if trace.timestamp else ""

    session = SessionDetail(
        session_id=trace.session_id or "",
        user=SessionUser(
            user_id=trace.user_id or "",
            name=trace.user_id or "Unknown",
            email="",
            mobile="",
            ip="",
            channel="Web",
        ),
        started_at=timestamp,
        turns=[
            SessionTurn(
                turn_index=0,
                role="user",
                timestamp=timestamp,
                content=user_input,
            ),
            SessionTurn(
                turn_index=1,
                role="assistant",
                timestamp=timestamp,
                content=blocked_response,
            ),
        ],
    )

    # Extract ticket from tags
    tags = trace.tags or []
    rule_id = ""
    for tag in tags:
        if tag.startswith("TKT-") or tag.startswith("RULE_"):
            rule_id = tag
            break
    if not rule_id:
        rule_id = f"trace_{trace.id[:12]}"

    return AlertDetail(
        alert_id=trace.id,
        rule=AlertRuleEmbed(
            rule_id=rule_id,
            name=rule_name,
            category=category,
            layer=layer,
            severity="High",
            rule_logic=l1.get("detected_pattern", "") if l1 else "",
            default_action="Block",
            description=f"Guardrail blocked: {category}",
        ),
        session=session,
        triggering_turn_index=0,
        l1_result=l1_result,
        l2_result=l2_result,
        runtime_action="Block",
        fallback_message=blocked_response,
        review_status="Pending",
        review_decision=None,
        review_comment=None,
        reviewer_email=None,
        reviewed_at=None,
        created_at=timestamp,
        processing_time_ms=int(trace.latency * 1000) if trace.latency else None,
    )


def is_langfuse_available() -> bool:
    """Check whether Langfuse is configured and reachable."""
    return _get_langfuse_client() is not None


def list_alerts_from_langfuse(
    *,
    session_id: str | None = None,
    user_id: str | None = None,
    category: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> AlertListResponse | None:
    """
    Fetch blocked traces from Langfuse and return them as an AlertListResponse.

    Returns None if Langfuse is unavailable (caller should fall back to seed).
    """
    client = _get_langfuse_client()
    if client is None:
        return None

    try:
        tags = ["guardrail_blocked"]
        if category:
            # Map GRAS category back to Langfuse tag
            reverse_map = {v.lower(): k for k, v in _CATEGORY_MAP.items()}
            lf_tag = reverse_map.get(category.lower(), category.lower())
            tags.append(lf_tag)

        kwargs: dict[str, Any] = {
            "tags": tags,
            "page": page,
            "limit": page_size,
            "order_by": "timestamp.DESC",
        }
        if user_id:
            kwargs["user_id"] = user_id
        if session_id:
            kwargs["session_id"] = session_id
        if date_from:
            kwargs["from_timestamp"] = datetime.fromisoformat(
                date_from.replace("Z", "+00:00")
            )
        if date_to:
            kwargs["to_timestamp"] = datetime.fromisoformat(
                date_to.replace("Z", "+00:00")
                if "T" in date_to
                else date_to + "T23:59:59+00:00"
            )

        result = client.api.trace.list(**kwargs)
        meta = result.meta
        items = [_trace_to_alert_summary(t) for t in (result.data or [])]

        return AlertListResponse(
            items=items,
            total=meta.total_items,
            page=meta.page,
            page_size=page_size,
        )
    except Exception:
        logger.exception("Failed to fetch blocked traces from Langfuse for GRAS")
        return None


def aggregate_alerts_from_langfuse(
    *,
    session_id: str | None = None,
    user_id: str | None = None,
    category: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> AlertAggregateResponse | None:
    """
    Build aggregate charts from Langfuse blocked traces.

    Returns None if Langfuse is unavailable.
    """
    # Build aggregate charts from Langfuse blocked traces.
    # Parallel fetch first 3 pages (300 items) to keep dashboard responsive
    all_items: list[AlertSummary] = []

    def _fetch_page(p: int):
        return list_alerts_from_langfuse(
            session_id=session_id,
            user_id=user_id,
            category=category,
            date_from=date_from,
            date_to=date_to,
            page=p,
            page_size=100,
        )

    with ThreadPoolExecutor(max_workers=3) as executor:
        futures = [executor.submit(_fetch_page, p) for p in range(1, 4)]
        for future in futures:
            response = future.result()
            if response and response.items:
                all_items.extend(response.items)

    items = all_items

    # By rule
    rule_counts: dict[str, int] = defaultdict(int)
    cat_counts: dict[str, int] = defaultdict(int)
    dec_counts: dict[str, int] = defaultdict(int)
    daily_alerts: dict[str, int] = defaultdict(int)
    daily_sessions: dict[str, set[str]] = defaultdict(set)

    for item in items:
        rule_counts[item.rule_name] += 1
        cat_counts[item.category] += 1
        dec_counts["Awaiting Review"] += 1  # All Langfuse traces are unreviewed

        day = item.created_at[:10] if item.created_at else ""
        if day:
            daily_alerts[day] += 1
            daily_sessions[day].add(item.session_id)

    # Build slices
    sorted_rules = sorted(rule_counts.items(), key=lambda x: -x[1])
    top5 = sorted_rules[:5]
    other = sum(c for _, c in sorted_rules[5:])
    by_rule = [AggregateSlice(name=n, count=c) for n, c in top5]
    if other:
        by_rule.append(AggregateSlice(name="Other", count=other))

    by_category = [
        AggregateSlice(name=k, count=v)
        for k, v in sorted(cat_counts.items(), key=lambda x: -x[1])
    ]
    by_decision = [
        AggregateSlice(name=k, count=v)
        for k, v in sorted(dec_counts.items(), key=lambda x: -x[1])
    ]

    # Daily counts — last 7 days
    today = datetime.now(timezone.utc).date()
    daily: list[DailyCountSlice] = []
    for i in range(6, -1, -1):
        d = (today - timedelta(days=i)).isoformat()
        daily.append(
            DailyCountSlice(
                date=d,
                sessions=len(daily_sessions.get(d, set())),
                alerts=daily_alerts.get(d, 0),
            )
        )

    return AlertAggregateResponse(
        by_rule=by_rule,
        by_category=by_category,
        by_decision=by_decision,
        daily=daily,
    )
