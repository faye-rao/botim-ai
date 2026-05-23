"""
In-memory store for GRAS.

v0 keeps everything in three dicts — `_rules`, `_sessions`, `_alerts`. This is
the only path that runs today; the PRD reserves the right to swap in a
PostgreSQL backend behind the same interface (`GRAS_DATABASE_URL`).

When that happens, the public functions in this module are the contract.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
import logging
from typing import Any

import uuid

from .schemas import (
    AggregateSlice,
    AlertAggregateResponse,
    AlertDetail,
    AlertListResponse,
    AlertRuleEmbed,
    AlertSummary,
    DailyCountSlice,
    ReviewDecision,
    RuleBase,
    RuleListItem,
    SessionDetail,
)

logger = logging.getLogger(__name__)


# ── Backing stores (process-local) ────────────────────────────────────────────

# rule_id -> dict (stored shape mirrors RuleBase)
_rules: dict[str, dict[str, Any]] = {}

# session_id -> dict (id, user dict, started_at, turns list[dict])
_sessions: dict[str, dict[str, Any]] = {}

# alert_id -> dict (full alert row including review fields)
_alerts: dict[str, dict[str, Any]] = {}


# ── Lifecycle ─────────────────────────────────────────────────────────────────


def reset() -> None:
    """Drop all data. Used by seed.py and by tests."""
    _rules.clear()
    _sessions.clear()
    _alerts.clear()
    logger.info("GRAS in-memory store reset")


def insert_rule(rule: dict[str, Any]) -> None:
    _rules[rule["rule_id"]] = rule


def insert_session(session: dict[str, Any]) -> None:
    _sessions[session["session_id"]] = session


def insert_alert(alert: dict[str, Any]) -> None:
    _alerts[alert["alert_id"]] = alert


# ── Read API ──────────────────────────────────────────────────────────────────


def list_rules(
    *,
    category: str | None = None,
    layer: str | None = None,
    status: str | None = None,
    search: str | None = None,
) -> list[RuleListItem]:
    """List rules with live aggregates. One pass over alerts; no N+1."""
    now = datetime.now(timezone.utc)
    cutoff_30d = now - timedelta(days=30)

    # Aggregate per rule_id in a single pass over alerts.
    triggers: dict[str, int] = defaultdict(int)
    last_trigger: dict[str, str | None] = defaultdict(lambda: None)
    pending: dict[str, int] = defaultdict(int)
    fp_30d: dict[str, int] = defaultdict(int)
    rev_30d: dict[str, int] = defaultdict(int)

    for alert in _alerts.values():
        rid = alert["rule_id"]
        triggers[rid] += 1

        prev = last_trigger[rid]
        if prev is None or alert["created_at"] > prev:
            last_trigger[rid] = alert["created_at"]

        if alert["review_status"] == "Pending":
            pending[rid] += 1
        elif alert["review_status"] == "Reviewed" and alert.get("reviewed_at"):
            try:
                rev_at = datetime.fromisoformat(
                    alert["reviewed_at"].replace("Z", "+00:00")
                )
            except ValueError:
                continue
            if rev_at >= cutoff_30d:
                rev_30d[rid] += 1
                if alert.get("review_decision") == "False Positive":
                    fp_30d[rid] += 1

    items: list[RuleListItem] = []
    needle = (search or "").strip().lower()
    for rule in _rules.values():
        if category and rule["category"] != category:
            continue
        if layer and rule["layer"] != layer:
            continue
        if status and rule["status"] != status:
            continue
        if (
            needle
            and needle not in rule["rule_id"].lower()
            and needle not in rule["name"].lower()
        ):
            continue

        rid = rule["rule_id"]
        denom = rev_30d[rid]
        fp_rate = (fp_30d[rid] / denom) if denom else 0.0
        items.append(
            RuleListItem(
                rule_id=rid,
                name=rule["name"],
                category=rule["category"],
                layer=rule["layer"],
                status=rule["status"],
                trigger_count=triggers[rid],
                last_trigger_at=last_trigger[rid],
                pending_count=pending[rid],
                fp_rate_30d=round(fp_rate, 4),
            )
        )

    items.sort(key=lambda r: (-r.trigger_count, r.rule_id))
    return items


def get_rule(rule_id: str) -> RuleBase | None:
    raw = _rules.get(rule_id)
    return RuleBase(**raw) if raw else None


def list_alerts_filtered(
    *,
    rule_id: str | None = None,
    session_id: str | None = None,
    user_id: str | None = None,
    category: str | None = None,
    layer: str | None = None,
    review_status: str | None = None,
    review_decision: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    page: int = 1,
    page_size: int = 50,
    sort: str = "created_at_desc",
) -> AlertListResponse:
    rows = list(_alerts.values())

    if rule_id:
        rows = [a for a in rows if a["rule_id"] == rule_id]
    if session_id:
        needle = session_id.lower()
        rows = [a for a in rows if needle in a["session_id"].lower()]
    if user_id:
        needle = user_id.lower()
        rows = [
            a
            for a in rows
            if needle
            in _sessions.get(a["session_id"], {})
            .get("user", {})
            .get("user_id", "")
            .lower()
        ]
    if category:
        rows = [a for a in rows if a["category"] == category]
    if layer:
        rows = [a for a in rows if a["layer"] == layer]
    if review_status:
        rows = [a for a in rows if a["review_status"] == review_status]
    if review_decision:
        rows = [a for a in rows if a.get("review_decision") == review_decision]
    if date_from:
        rows = [a for a in rows if a["created_at"] >= date_from]
    if date_to:
        # inclusive end-of-day if a bare date was passed
        upper = date_to if "T" in date_to else date_to + "T23:59:59+00:00"
        rows = [a for a in rows if a["created_at"] <= upper]

    reverse = sort != "created_at_asc"
    rows.sort(key=lambda a: a["created_at"], reverse=reverse)

    total = len(rows)
    page = max(1, page)
    page_size = max(1, min(200, page_size))
    start = (page - 1) * page_size
    end = start + page_size

    items = [_to_alert_summary(a) for a in rows[start:end]]
    return AlertListResponse(items=items, total=total, page=page, page_size=page_size)


def get_alert_detail(alert_id: str) -> AlertDetail | None:
    raw = _alerts.get(alert_id)
    if not raw:
        return None

    rule = _rules.get(raw["rule_id"])
    session = _sessions.get(raw["session_id"])
    if not rule or not session:
        logger.warning(
            "Alert %s references missing rule/session — returning None",
            alert_id,
        )
        return None

    return AlertDetail(
        alert_id=raw["alert_id"],
        rule=AlertRuleEmbed(
            rule_id=rule["rule_id"],
            name=rule["name"],
            category=rule["category"],
            layer=rule["layer"],
            severity=rule["severity"],
            rule_logic=rule["rule_logic"],
            default_action=rule["default_action"],
            description=rule["description"],
        ),
        session=SessionDetail(**session),
        triggering_turn_index=raw["triggering_turn_index"],
        l1_result=raw.get("l1_result"),
        l2_result=raw.get("l2_result"),
        runtime_action=raw["runtime_action"],
        fallback_message=raw.get("fallback_message"),
        review_status=raw["review_status"],
        review_decision=raw.get("review_decision"),
        review_comment=raw.get("review_comment"),
        reviewer_email=raw.get("reviewer_email"),
        reviewed_at=raw.get("reviewed_at"),
        created_at=raw["created_at"],
        processing_time_ms=raw.get("processing_time_ms"),
    )


def list_recent_alerts_for_rule(rule_id: str, limit: int = 50) -> list[AlertSummary]:
    rows = [a for a in _alerts.values() if a["rule_id"] == rule_id]
    rows.sort(key=lambda a: a["created_at"], reverse=True)
    return [_to_alert_summary(a) for a in rows[:limit]]


# ── Write API ─────────────────────────────────────────────────────────────────


class AlertNotFoundError(Exception):
    pass


class AlreadyReviewedError(Exception):
    pass


def submit_review(
    alert_id: str,
    decision: ReviewDecision,
    comment: str | None,
    reviewer_email: str,
) -> AlertSummary:
    raw = _alerts.get(alert_id)
    if not raw:
        raise AlertNotFoundError(alert_id)
    if raw["review_status"] == "Reviewed":
        raise AlreadyReviewedError(alert_id)

    raw["review_status"] = "Reviewed"
    raw["review_decision"] = decision
    raw["review_comment"] = comment
    raw["reviewer_email"] = reviewer_email
    raw["reviewed_at"] = datetime.now(timezone.utc).isoformat()
    return _to_alert_summary(raw)


def get_stats() -> tuple[int, int]:
    """Return (pending_total, reviewed_today_utc)."""
    today_utc = datetime.now(timezone.utc).date().isoformat()
    pending = 0
    reviewed_today = 0
    for alert in _alerts.values():
        if alert["review_status"] == "Pending":
            pending += 1
        reviewed_at = alert.get("reviewed_at")
        if reviewed_at and reviewed_at.startswith(today_utc):
            reviewed_today += 1
    return pending, reviewed_today


def create_rule(data: dict[str, Any]) -> RuleBase:
    rule_id = f"rule_{uuid.uuid4().hex[:8]}"
    rule: dict[str, Any] = {
        "rule_id": rule_id,
        "rule_logic": "",
        "created_at": datetime.now(timezone.utc).isoformat(),
        **data,
    }
    _rules[rule_id] = rule
    return RuleBase(**{k: v for k, v in rule.items() if k in RuleBase.model_fields})


def update_rule(rule_id: str, updates: dict[str, Any]) -> RuleBase | None:
    raw = _rules.get(rule_id)
    if not raw:
        return None
    for k, v in updates.items():
        raw[k] = v
    return RuleBase(**{k: v for k, v in raw.items() if k in RuleBase.model_fields})


def aggregate_alerts(
    *,
    rule_id: str | None = None,
    session_id: str | None = None,
    user_id: str | None = None,
    category: str | None = None,
    layer: str | None = None,
    review_status: str | None = None,
    review_decision: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> AlertAggregateResponse:
    rows = list(_alerts.values())

    if rule_id:
        rows = [a for a in rows if a["rule_id"] == rule_id]
    if session_id:
        needle = session_id.lower()
        rows = [a for a in rows if needle in a["session_id"].lower()]
    if user_id:
        needle = user_id.lower()
        rows = [
            a
            for a in rows
            if needle
            in _sessions.get(a["session_id"], {})
            .get("user", {})
            .get("user_id", "")
            .lower()
        ]
    if category:
        rows = [a for a in rows if a["category"] == category]
    if layer:
        rows = [a for a in rows if a["layer"] == layer]
    if review_status:
        rows = [a for a in rows if a["review_status"] == review_status]
    if review_decision:
        rows = [a for a in rows if a.get("review_decision") == review_decision]
    if date_from:
        rows = [a for a in rows if a["created_at"] >= date_from]
    if date_to:
        upper = date_to if "T" in date_to else date_to + "T23:59:59+00:00"
        rows = [a for a in rows if a["created_at"] <= upper]

    rule_counts: dict[str, int] = defaultdict(int)
    cat_counts: dict[str, int] = defaultdict(int)
    dec_counts: dict[str, int] = defaultdict(int)

    for a in rows:
        rule = _rules.get(a["rule_id"], {})
        rule_counts[rule.get("name", a["rule_id"])] += 1
        cat_counts[a["category"]] += 1
        if a["review_status"] == "Pending" or not a.get("review_decision"):
            dec_counts["Awaiting Review"] += 1
        else:
            dec_counts[a["review_decision"]] += 1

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

    daily = _daily_counts(rows, date_from=date_from, date_to=date_to)

    return AlertAggregateResponse(
        by_rule=by_rule, by_category=by_category, by_decision=by_decision, daily=daily
    )


def _daily_counts(
    rows: list[dict[str, Any]],
    *,
    date_from: str | None,
    date_to: str | None,
) -> list[DailyCountSlice]:
    """Daily session/alert counts over a contiguous window, capped at 7 days.

    Window resolution:
    - end = parsed `date_to` (date part) if present, else today UTC
    - start = parsed `date_from` (date part) if present, else end - 6 days
    - if window > 7 days, anchor to end and trim to last 7 (matches the chart cap)
    """
    today = datetime.now(timezone.utc).date()
    end = _parse_day(date_to) or today
    start = _parse_day(date_from) or (end - timedelta(days=6))
    if start > end:
        start = end - timedelta(days=6)
    if (end - start).days > 6:
        start = end - timedelta(days=6)

    alert_counts: dict[str, int] = defaultdict(int)
    session_sets: dict[str, set[str]] = defaultdict(set)
    for a in rows:
        d = a["created_at"][:10]
        alert_counts[d] += 1
        session_sets[d].add(a["session_id"])

    out: list[DailyCountSlice] = []
    cur = start
    while cur <= end:
        key = cur.isoformat()
        out.append(
            DailyCountSlice(
                date=key,
                sessions=len(session_sets.get(key, set())),
                alerts=alert_counts.get(key, 0),
            )
        )
        cur += timedelta(days=1)
    return out


def _parse_day(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


# ── Helpers ───────────────────────────────────────────────────────────────────


def _to_alert_summary(alert: dict[str, Any]) -> AlertSummary:
    rule = _rules.get(alert["rule_id"], {})
    session = _sessions.get(alert["session_id"], {})
    return AlertSummary(
        alert_id=alert["alert_id"],
        session_id=alert["session_id"],
        user_id=session.get("user", {}).get("user_id", ""),
        rule_id=alert["rule_id"],
        rule_name=rule.get("name", ""),
        category=alert["category"],
        layer=alert["layer"],
        runtime_action=alert["runtime_action"],
        review_status=alert["review_status"],
        review_decision=alert.get("review_decision"),
        reviewed_at=alert.get("reviewed_at"),
        created_at=alert["created_at"],
    )
