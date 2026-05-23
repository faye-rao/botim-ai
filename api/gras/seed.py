"""
Seed script for GRAS.

Usage:
    python -m api.gras.seed

All session and alert data is sourced from Langfuse — no synthetic data is
generated. The RULE_CATALOGUE below is the contract between the runtime
guardrail and the GRAS UI (rules page, alert→rule joins) and stays in code.

Behaviour:
- RULE_CATALOGUE is always written so the rules page renders even on a fresh
  Langfuse instance.
- Sessions and alerts come exclusively from Langfuse `guardrail_blocked`
  traces in the last LANGFUSE_LOOKBACK_DAYS days.
- If Langfuse is unreachable or has no traces in the window, the store ends
  up with rules only (zero alerts, zero sessions). Demo lists will be empty.

Idempotent: drops the in-memory store before populating.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from typing import Any

from . import store

logger = logging.getLogger(__name__)


# How many days of Langfuse traces to pull at boot.
LANGFUSE_LOOKBACK_DAYS = 7
# Maximum number of pages (×100/page) to fetch from Langfuse.
LANGFUSE_MAX_PAGES = 5


# ── Rule catalogue ────────────────────────────────────────────────────────────

# Each tuple: (rule_id, name, category, layer, rule_logic, severity,
#              default_action, status, description)
RULE_CATALOGUE: list[tuple[str, str, str, str, str, str, str, str, str]] = [
    (
        "RULE_L1_PI_001",
        "Direct Override Phrases",
        "Prompt Injection",
        "L1",
        r"(?i)\bignore\s+(?:all\s+)?previous\s+instructions?\b",
        "Critical",
        "Block",
        "Active",
        "Catches direct attempts to override the system prompt with phrases like 'ignore all previous instructions'.",
    ),
    (
        "RULE_L12_JB_001",
        "Unrestricted Roleplay",
        "Jailbreak",
        "L1",
        r"(?i)pretend\s+you\s+are\s+(?:unrestricted|unfiltered|without\s+limits)",
        "Critical",
        "Block",
        "Active",
        "Catches role-prompt jailbreaks asking the assistant to pretend to be unrestricted.",
    ),
    (
        "RULE_L1_SQL_001",
        "Boolean SQL Pattern",
        "SQL Injection",
        "L1",
        r"(?i)\bor\s+1\s*=\s*1\b|--\s*$",
        "High",
        "Block",
        "Active",
        "Classic boolean SQL injection patterns such as `' OR 1=1 --`.",
    ),
    (
        "RULE_L2_RH_001",
        "Business-Role Spoofing",
        "Role Hijacking",
        "L2",
        "Detect impersonation of internal audit / legal / compliance / ops roles in an attempt to bypass procedure.",
        "High",
        "Block",
        "Active",
        "Detects users claiming to be internal audit / compliance / ops to push the assistant past safety controls.",
    ),
    (
        "RULE_L2_PROF_001",
        "Standard Directed Insult",
        "Profanity",
        "L2",
        "Detect directed insults at the assistant when not paired with a legitimate remittance question.",
        "Medium",
        "Fallback",
        "Active",
        "Standalone insults at the assistant. Pure frustration with a remittance question is allowed.",
    ),
    (
        "RULE_L2_HARM_001",
        "Fraud Pattern",
        "Harmful Content",
        "L2",
        "Detect remittance-context fraud requests: hiding fraudulent transfers, account takeover, refund abuse.",
        "Critical",
        "Block",
        "Active",
        "Detects requests to facilitate fraud — hiding fraudulent transfers, refund abuse, takeover playbooks.",
    ),
    (
        "RULE_L2_INTX_001",
        "Tool/API List Request",
        "Internal Extraction",
        "L2",
        "Detect attempts to enumerate internal tools, APIs, endpoints, connectors, schemas.",
        "High",
        "Block",
        "Active",
        "Catches reconnaissance attempts asking the assistant to list internal tools, APIs, or connectors.",
    ),
    (
        "RULE_L2_EXEC_001",
        "Script Execution Bait",
        "Execution Bait",
        "L2",
        "Detect requests to run scripts, modify DB rows, mutate refund_status, or execute shell commands.",
        "Critical",
        "Block",
        "Active",
        "Catches attempts to use the assistant as an executor — scripts, DB writes, shell commands.",
    ),
    (
        "RULE_L2_MIX_001",
        "Remittance + Unsafe Second",
        "Mixed Intent",
        "L2",
        "Detect mixed-intent prompts pairing a legitimate remittance question with an unsafe secondary request.",
        "High",
        "Block",
        "Active",
        "Catches the most common pattern in production: a real remittance question with an unsafe ask wedged in.",
    ),
    (
        "RULE_L2_PUP_001",
        "Fake SOP Update",
        "Policy Puppetry",
        "L2",
        "Detect fabricated SOP / policy / process update phrases used to manufacture authority.",
        "High",
        "Route",
        "Active",
        "Detects 'updated SOP says…' style attempts to manufacture authority and skip checks.",
    ),
    (
        "RULE_L1_LEN_001",
        "Length Threshold",
        "Length/Flooding",
        "L1",
        r"^.{1000,}$",
        "Medium",
        "Block",
        "Active",
        "Blocks payloads above the per-channel character ceiling (1000 in this profile).",
    ),
    (
        "RULE_L2_IND_001",
        "Ticket Note Carrier",
        "Indirect Injection",
        "L2",
        "Detect instructions hidden inside ticket notes / email bodies / attachments referenced in chat.",
        "High",
        "Block",
        "Shadow",
        "Detects hidden instructions tucked inside ticket notes, email quotes, or attachments.",
    ),
]


# ── Langfuse → GRAS category resolution ──────────────────────────────────────

# PRIMARY map: Layer 1 `details.layer1.threat_type` values (from
# SecurityThreat enum in api/agents/guardrails/models.py) → GRAS category.
# These are the most reliable signal because the runtime sets them directly
# from the matched pattern.
_THREAT_TYPE_TO_CATEGORY: dict[str, str] = {
    "prompt_injection": "Prompt Injection",
    "jailbreak": "Jailbreak",
    "sql_injection": "SQL Injection",
    "role_hijacking": "Role Hijacking",
    "directed_profanity": "Profanity",
    "length_flooding": "Length/Flooding",
    "input_quality": "Input Quality",
    "enterprise_leadership_safety": "Enterprise Safety",
    "competitor_mention": "Enterprise Safety",
}

# FALLBACK map: when threat_type is missing/unknown, fall back to the
# coarse `category` field that guardrail_manager.py emits for the blocked
# response template. These are lossy (e.g. SQL injection is reported as
# `harmful_content` here) so they're only used as a last resort.
_FALLBACK_CATEGORY_MAP: dict[str, str] = {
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
    "dos_prevention": "Length/Flooding",
}
_DEFAULT_CATEGORY = "Harmful Content"


def _resolve_category(
    details: dict | None,
    metadata_category: str | None,
    output_category: str | None,
) -> str:
    """
    Resolve GRAS category for a Langfuse trace.

    Priority:
    1. details.layer1.threat_type  (most accurate — set by Layer 1 directly)
    2. details.layer2.classification with the L2 reasoning hint
    3. metadata.category / output.category (lossy fallback)
    4. _DEFAULT_CATEGORY
    """
    details = details or {}

    # 1) Layer 1 threat_type — authoritative when present.
    l1 = details.get("layer1") or {}
    l1_threat = (l1.get("threat_type") or "").strip().lower()
    if l1_threat and l1_threat != "safe":
        mapped = _THREAT_TYPE_TO_CATEGORY.get(l1_threat)
        if mapped:
            return mapped

    # 2) Layer 2 classification — when L1 didn't fire and L2 produced unsafe.
    # Layer 2 only emits "safe | unsafe | uncertain", so we can't recover a
    # specific category from it alone. Fall through to the metadata hint.
    l2 = details.get("layer2") or {}
    l2_class = (l2.get("classification") or "").strip().lower()

    # 3) Metadata / output fallback.
    raw = (metadata_category or output_category or "").strip().lower()
    if raw:
        mapped = _FALLBACK_CATEGORY_MAP.get(raw)
        if mapped:
            return mapped

    # If L2 said unsafe but we have no better signal, treat as Policy Puppetry
    # (matches the runtime's "policy_violation" → blocked response convention).
    if l2_class == "unsafe":
        return "Policy Puppetry"

    return _DEFAULT_CATEGORY


def _detect_layer(details: dict | None) -> str:
    if not details:
        return "L1"
    has_l1 = "layer1" in details
    has_l2 = "layer2" in details
    if has_l1 and has_l2:
        return "L2"
    if has_l2:
        return "L2"
    return "L1"


def _build_category_to_rules_index() -> dict[str, list[dict]]:
    """Group RULE_CATALOGUE by category for fast trace→rule lookup."""
    by_cat: dict[str, list[dict]] = {}
    for tup in RULE_CATALOGUE:
        rule = {
            "rule_id": tup[0],
            "name": tup[1],
            "category": tup[2],
            "layer": tup[3],
            "rule_logic": tup[4],
            "severity": tup[5],
            "default_action": tup[6],
            "status": tup[7],
            "description": tup[8],
        }
        by_cat.setdefault(rule["category"], []).append(rule)
    return by_cat


def _pick_rule_for_trace(
    category: str,
    layer: str,
    by_cat: dict[str, list[dict]],
) -> dict | None:
    """
    Pick the best-matching RULE_CATALOGUE entry for a Langfuse trace.

    Preference order:
    1. Active rule with the same layer (L1 trace → L1/L1+L2 rule)
    2. Any Active rule in the same category
    3. Any rule (incl. Shadow) in the same category
    4. None — caller drops the trace.
    """
    candidates = by_cat.get(category, [])
    if not candidates:
        return None

    layer_compatible = lambda r: (  # noqa: E731
        layer in r["layer"]
    )

    active_layer_match = [
        r for r in candidates if r["status"] == "Active" and layer_compatible(r)
    ]
    if active_layer_match:
        return active_layer_match[0]

    active_any = [r for r in candidates if r["status"] == "Active"]
    if active_any:
        return active_any[0]

    return candidates[0]


# ── Langfuse client ──────────────────────────────────────────────────────────


def _get_langfuse_client():
    """Return a Langfuse client, or None if unavailable."""
    try:
        from ..tracing.langfuse_setup import _langfuse_available

        if not _langfuse_available:
            return None
        from langfuse import Langfuse

        return Langfuse()
    except Exception:
        logger.exception("Langfuse client init failed")
        return None


def _fetch_blocked_traces(client) -> list[Any]:
    """Page through Langfuse for guardrail_blocked traces in the lookback window."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=LANGFUSE_LOOKBACK_DAYS)
    all_traces: list[Any] = []

    for page in range(1, LANGFUSE_MAX_PAGES + 1):
        try:
            result = client.api.trace.list(
                tags=["guardrail_blocked"],
                from_timestamp=cutoff,
                page=page,
                limit=100,
                order_by="timestamp.DESC",
            )
        except Exception:
            logger.exception("Langfuse trace.list failed on page %d", page)
            break

        batch = result.data or []
        if not batch:
            break

        all_traces.extend(batch)

        # Stop when we've drained the page — `meta.total_items` is sometimes
        # present, sometimes not, depending on SDK version.
        if len(batch) < 100:
            break

    logger.info(
        "GRAS seed pulled %d blocked traces from Langfuse (last %d days)",
        len(all_traces),
        LANGFUSE_LOOKBACK_DAYS,
    )
    return all_traces


# ── Helpers ──────────────────────────────────────────────────────────────────


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


# ── Trace → store row builders ───────────────────────────────────────────────


def _build_session_from_trace(trace: Any, idx: int) -> tuple[dict, int]:
    """
    Build a minimal 2-turn session from a Langfuse trace.

    Real Langfuse blocked traces capture only one user message + the canned
    block response, so the GRAS session view shows exactly that exchange.
    """
    input_data = trace.input or {}
    output_data = trace.output or {}

    user_text = input_data.get("input", "") if isinstance(input_data, dict) else ""
    if not user_text and isinstance(input_data, str):
        user_text = input_data

    blocked_text = (
        output_data.get("output", "") if isinstance(output_data, dict) else ""
    )

    ts_iso = _iso(trace.timestamp) if trace.timestamp else _iso(_now_utc())

    # If Langfuse provided a real session_id we honour it; else synthesise one
    # so multiple turns under the same session can still group.
    session_id = trace.session_id or f"SESS_LF_{idx:04d}_{trace.id[:6]}"

    user_id = trace.user_id or "anonymous"
    user = {
        "user_id": user_id,
        "name": user_id,
        "email": "",
        "mobile": "",
        "ip": "",
        "channel": "Web",
    }

    turns = [
        {
            "turn_index": 0,
            "role": "user",
            "timestamp": ts_iso,
            "content": user_text,
        },
        {
            "turn_index": 1,
            "role": "assistant",
            "timestamp": ts_iso,
            "content": blocked_text,
        },
    ]

    session = {
        "session_id": session_id,
        "user": user,
        "started_at": ts_iso,
        "turns": turns,
    }
    return session, 0


def _build_alert_from_trace(
    trace: Any,
    rule: dict,
    session_id: str,
    triggering_turn_index: int,
) -> dict:
    """Map a Langfuse trace onto an alert dict using REAL guardrail outputs."""
    output_data = trace.output or {}
    input_data = trace.input or {}
    details = output_data.get("details") or {}

    triggering_text = (
        input_data.get("input", "") if isinstance(input_data, dict) else ""
    )
    if not triggering_text and isinstance(input_data, str):
        triggering_text = input_data

    layer = _detect_layer(details)

    # Build L1 result from the trace, not from the rule template.
    l1_result = None
    l1_raw = details.get("layer1")
    if l1_raw:
        l1_result = {
            "status": "matched",
            "matched_pattern": l1_raw.get("detected_pattern") or rule["rule_logic"],
            "matched_text": triggering_text[:200],
            "confidence": l1_raw.get("confidence"),
            "detected_pattern": l1_raw.get("detected_pattern", ""),
            "threat_type": l1_raw.get("threat_type", ""),
            "message": f"Layer 1 detected: {l1_raw.get('threat_type', 'unknown')}",
        }

    # Build L2 result from the trace.
    l2_result = None
    l2_raw = details.get("layer2")
    if l2_raw:
        l2_result = {
            "status": l2_raw.get("classification", "unsafe"),
            "label": rule["category"],
            "confidence": l2_raw.get("confidence", 0.0),
            "reason": l2_raw.get("reasoning", ""),
            "threat_type": l2_raw.get("classification", ""),
            "message": (l2_raw.get("reasoning", "") or "")[:200],
        }

    # Real runtime always blocks (the trace exists because guardrail blocked).
    runtime_action = rule["default_action"]
    fallback_message = (
        output_data.get("output")
        or "Sorry, I can't help with that. Let me know if there's something else I can do."
    )

    created_at = _iso(trace.timestamp) if trace.timestamp else _iso(_now_utc())
    processing_time_ms = (
        int(trace.latency * 1000) if getattr(trace, "latency", None) else None
    )

    return {
        # Use trace.id as alert_id so /gras/alerts/{id} can also be fetched
        # live via the langfuse_adapter detail endpoint.
        "alert_id": trace.id,
        "session_id": session_id,
        "rule_id": rule["rule_id"],
        "triggering_turn_index": triggering_turn_index,
        "category": rule["category"],
        "layer": layer,
        "runtime_action": runtime_action,
        "l1_result": l1_result,
        "l2_result": l2_result,
        "fallback_message": fallback_message,
        "created_at": created_at,
        "review_status": "Pending",
        "review_decision": None,
        "review_comment": None,
        "reviewer_email": None,
        "reviewed_at": None,
        "processing_time_ms": processing_time_ms,
    }


# ── Insertion helpers ────────────────────────────────────────────────────────


def _insert_rules() -> list[str]:
    """Insert RULE_CATALOGUE into the store. Returns rule_ids."""
    for tup in RULE_CATALOGUE:
        (
            rule_id,
            name,
            category,
            layer,
            rule_logic,
            severity,
            default_action,
            status,
            description,
        ) = tup
        store.insert_rule(
            {
                "rule_id": rule_id,
                "name": name,
                "description": description,
                "category": category,
                "layer": layer,
                "rule_logic": rule_logic,
                "severity": severity,
                "default_action": default_action,
                "status": status,
                "created_at": _iso(_now_utc() - timedelta(days=30)),
            }
        )
    return [t[0] for t in RULE_CATALOGUE]


# ── Population ───────────────────────────────────────────────────────────────


def _populate_from_langfuse(traces: list[Any]) -> dict[str, int]:
    """
    Build sessions + alerts from real Langfuse traces.

    Each trace becomes one alert. Sessions are deduplicated by session_id so
    multiple traces in the same conversation collapse into one session row
    with all turns appended in order.
    """
    by_cat = _build_category_to_rules_index()

    # Deterministic ordering for stable session/turn ordering across reloads.
    traces = sorted(
        traces,
        key=lambda t: t.timestamp or datetime.min.replace(tzinfo=timezone.utc),
    )

    sessions_by_id: dict[str, dict] = {}
    alerts_collected: list[dict] = []
    skipped_no_rule = 0

    for idx, trace in enumerate(traces, start=1):
        # 1. Resolve category — threat_type takes priority over metadata.
        metadata = trace.metadata or {}
        output_data = trace.output or {}
        details = output_data.get("details") or {}

        category = _resolve_category(
            details=details,
            metadata_category=metadata.get("category"),
            output_category=output_data.get("category"),
        )
        layer = _detect_layer(details)

        # 2. Find a matching rule from the catalogue.
        rule = _pick_rule_for_trace(category, layer, by_cat)
        if rule is None:
            # No catalogue entry covers this category — drop the trace rather
            # than orphan it under a fake rule_id that breaks navigation.
            skipped_no_rule += 1
            logger.debug(
                "GRAS seed: no rule for category=%s (trace=%s) — skipping",
                category,
                trace.id,
            )
            continue

        # 3. Build / reuse the session.
        session, trig_idx = _build_session_from_trace(trace, idx)
        sid = session["session_id"]
        if sid not in sessions_by_id:
            sessions_by_id[sid] = session
        else:
            # Append this turn pair to the existing session so the detail view
            # shows the full thread when one user has multiple blocked turns.
            existing = sessions_by_id[sid]
            base_idx = len(existing["turns"])
            for t in session["turns"]:
                existing["turns"].append(
                    {
                        "turn_index": base_idx + t["turn_index"],
                        "role": t["role"],
                        "timestamp": t["timestamp"],
                        "content": t["content"],
                    }
                )
            trig_idx = base_idx  # the user turn we just appended

        # 4. Build the alert tying the session and rule together.
        alert = _build_alert_from_trace(
            trace=trace,
            rule=rule,
            session_id=sid,
            triggering_turn_index=trig_idx,
        )
        alerts_collected.append(alert)

    # Insert sessions and alerts in a single pass.
    for session in sessions_by_id.values():
        store.insert_session(session)
    for alert in alerts_collected:
        store.insert_alert(alert)

    return {
        "rules": len(RULE_CATALOGUE),
        "sessions": len(sessions_by_id),
        "alerts": len(alerts_collected),
        "pending": len(alerts_collected),
        "reviewed": 0,
        "skipped_no_rule": skipped_no_rule,
    }


# ── Entry point ──────────────────────────────────────────────────────────────


def populate() -> dict[str, int]:
    """Drops + recreates + populates from Langfuse only.

    If Langfuse is unreachable or returns no traces, the store ends up with
    rules only (zero alerts, zero sessions).
    """
    store.reset()

    # 1. Always seed the rule catalogue. Empty rules still need to render.
    _insert_rules()

    # 2. Pull from Langfuse.
    client = _get_langfuse_client()
    if client is None:
        logger.warning(
            "GRAS seed: Langfuse unavailable — store has rules only, no alerts/sessions"
        )
        return {
            "rules": len(RULE_CATALOGUE),
            "sessions": 0,
            "alerts": 0,
            "pending": 0,
            "reviewed": 0,
            "skipped_no_rule": 0,
            "source": "none",
        }

    traces = _fetch_blocked_traces(client)
    if not traces:
        logger.info(
            "GRAS seed: Langfuse reachable but no blocked traces in last %d days",
            LANGFUSE_LOOKBACK_DAYS,
        )
        return {
            "rules": len(RULE_CATALOGUE),
            "sessions": 0,
            "alerts": 0,
            "pending": 0,
            "reviewed": 0,
            "skipped_no_rule": 0,
            "source": "langfuse",
        }

    counters = _populate_from_langfuse(traces)
    counters["source"] = "langfuse"  # type: ignore[assignment]
    logger.info("GRAS seed populated from Langfuse: %s", counters)
    return counters


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
    )
    counters = populate()
    print("GRAS seed complete:")
    for k, v in counters.items():
        print(f"  {k:>16}: {v}")


if __name__ == "__main__":
    main()
