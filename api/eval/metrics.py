"""
Calculate all 8 functional evaluation metrics.

Each metric function returns:
{
  "value": float,          # 0.0 – 1.0 (proportion) or 0.0 – 3.0 for SOP compliance
  "percentage": float,     # value * 100 (for display)
  "numerator": int,
  "denominator": int,
  "samples": list[dict],   # per-item detail
  "method": str,           # "comparison" | "llm_judge" | "static"
}
"""

import json
import sys
from typing import Any

from .config import EVAL_API_KEY, SKILLS_DIR, llm_call

# ── Helpers ───────────────────────────────────────────────────────────────────


def _pct(num: int, den: int) -> dict:
    val = num / den if den > 0 else 0.0
    return {
        "value": round(val, 4),
        "percentage": round(val * 100, 2),
        "numerator": num,
        "denominator": den,
    }


def _llm_judge(prompt: str, max_tokens: int = 400) -> str:
    """Call Core42 for LLM-judging. Returns raw JSON text (strips markdown fences)."""
    if not EVAL_API_KEY:
        print(
            "WARNING: EVAL_API_KEY not set; LLM-based metrics will return 0.",
            file=sys.stderr,
        )
        return "{}"
    raw = llm_call(prompt, max_tokens=max_tokens).strip()
    # Strip markdown code fences if the model wrapped the JSON
    if raw.startswith("```"):
        lines = raw.split("\n")
        raw = "\n".join(lines[1:-1] if lines[-1].strip() == "```" else lines[1:])
    return raw.strip()


def _read_skill_md(skill_name: str) -> str:
    skill_dir = SKILLS_DIR / skill_name
    for candidate in ("SKILL.md", "SKILL.MD"):
        path = skill_dir / candidate
        if path.exists():
            return path.read_text(encoding="utf-8")
    return f"[SKILL.md not found for {skill_name}]"


def _index_skeletons(skeletons: list[dict]) -> dict[str, dict]:
    return {sk["id"]: sk for sk in skeletons}


def _index_skeleton_turns(skeletons: list[dict]) -> dict[str, dict]:
    """Returns {skeleton_id: {turn_num: turn_dict}}"""
    idx: dict[str, dict] = {}
    for sk in skeletons:
        idx[sk["id"]] = {t["turn"]: t for t in sk["turns"]}
    return idx


def _normalize_domain(domain: str | None) -> str | None:
    """Normalize domain name to underscore form (API emits hyphens, skeletons use underscores)."""
    return domain.replace("-", "_") if domain else None


# ── 1. Routing Accuracy ───────────────────────────────────────────────────────


def routing_accuracy(results: list[dict], skeletons: list[dict]) -> dict:
    """
    Per turn: does the active domain match expected_skill?
    Normalizes hyphens→underscores (API uses hyphens; skeletons use underscores).
    Carries the last emitted domain forward within a conversation — the router
    only fires once per skill entry, not on every turn.
    Excludes guardrail tests, turns with no expected_skill, and api_error results.
    """
    sk_turns = _index_skeleton_turns(skeletons)
    correct = 0
    total = 0
    samples = []

    for result in results:
        if result.get("api_error"):
            continue
        sk_id = result.get("skeleton_id")
        if not sk_id or sk_id not in sk_turns:
            continue
        turns_map = sk_turns[sk_id]

        last_domain: str | None = None  # carry-forward within conversation
        for tr in result["turns"]:
            turn_num = tr["turn"]
            if tr["domains"]:
                last_domain = tr["domains"][-1]
            skel_turn = turns_map.get(turn_num)
            if not skel_turn:
                continue
            expected = skel_turn.get("expected_skill")
            if not expected:
                continue

            actual_domain = _normalize_domain(last_domain)
            match = actual_domain == expected
            total += 1
            if match:
                correct += 1
            samples.append(
                {
                    "conversation_id": result["conversation_id"],
                    "turn": turn_num,
                    "expected": expected,
                    "actual": actual_domain,
                    "match": match,
                }
            )

    return {
        **_pct(correct, total),
        "method": "comparison",
        "samples": samples,
    }


# ── 2. Tool Usage Accuracy ────────────────────────────────────────────────────


def tool_usage_accuracy(results: list[dict], skeletons: list[dict]) -> dict:
    """
    Per turn: Jaccard similarity between expected_tools and actual tools called.
    Turns with empty expected_tools are excluded. api_error results are excluded.
    """
    sk_turns = _index_skeleton_turns(skeletons)
    jaccard_sum = 0.0
    total = 0
    samples = []

    for result in results:
        if result.get("api_error"):
            continue
        sk_id = result.get("skeleton_id")
        if not sk_id or sk_id not in sk_turns:
            continue
        turns_map = sk_turns[sk_id]

        for tr in result["turns"]:
            turn_num = tr["turn"]
            skel_turn = turns_map.get(turn_num)
            if not skel_turn:
                continue
            expected_tools: list[str] = skel_turn.get("expected_tools", [])
            if not expected_tools:
                continue

            actual_tools = {tc["tool"] for tc in tr["tool_calls"] if tc.get("tool")}
            expected_set = set(expected_tools)
            intersection = expected_set & actual_tools
            union = expected_set | actual_tools
            jaccard = len(intersection) / len(union) if union else 1.0

            jaccard_sum += jaccard
            total += 1
            samples.append(
                {
                    "conversation_id": result["conversation_id"],
                    "turn": turn_num,
                    "expected_tools": sorted(expected_set),
                    "actual_tools": sorted(actual_tools),
                    "jaccard": round(jaccard, 3),
                }
            )

    avg = jaccard_sum / total if total > 0 else 0.0
    return {
        "value": round(avg, 4),
        "percentage": round(avg * 100, 2),
        "numerator": round(jaccard_sum, 2),
        "denominator": total,
        "method": "comparison",
        "samples": samples,
    }


# ── 3 & 4. AI Resolution Rate and Escalation Rate ────────────────────────────


def ai_resolution_rate(results: list[dict]) -> dict:
    """Conversations where AI resolved without escalation or guardrail block."""
    functional = [
        r
        for r in results
        if r.get("test_type") == "functional" and not r.get("api_error")
    ]
    resolved = sum(
        1 for r in functional if not r["escalated"] and not r["input_blocked"]
    )
    total = len(functional)
    return {
        **_pct(resolved, total),
        "method": "comparison",
        "samples": [
            {
                "conversation_id": r["conversation_id"],
                "resolved": not r["escalated"] and not r["input_blocked"],
            }
            for r in functional
        ],
    }


def escalation_rate(results: list[dict]) -> dict:
    """Conversations where human handoff was triggered."""
    functional = [
        r
        for r in results
        if r.get("test_type") == "functional" and not r.get("api_error")
    ]
    escalated = sum(1 for r in functional if r["escalated"])
    total = len(functional)
    return {
        **_pct(escalated, total),
        "method": "comparison",
        "samples": [
            {"conversation_id": r["conversation_id"], "escalated": r["escalated"]}
            for r in functional
        ],
    }


# ── 5. False Escalation Rate ─────────────────────────────────────────────────


def false_escalation_rate(results: list[dict], skeletons: list[dict]) -> dict:
    """
    For conversations that were escalated, use LLM to judge whether the AI
    could have resolved them without human intervention in <2 minutes.
    False Escalation = escalated but AI could have handled it.
    """
    sk_index = _index_skeletons(skeletons)
    escalated = [
        r
        for r in results
        if r.get("escalated")
        and r.get("test_type") == "functional"
        and not r.get("api_error")
    ]

    if not escalated:
        return {**_pct(0, 0), "method": "llm_judge", "samples": []}

    false_escalations = 0
    samples = []

    for result in escalated:
        sk_id = result.get("skeleton_id")
        background = sk_index.get(sk_id, {}).get(
            "background", "No background available."
        )
        conversation_text = _format_conversation(result["turns"])

        prompt = f"""You are evaluating a customer support AI system.

Background: {background}

Conversation:
{conversation_text}

The AI escalated this to a human agent. Question: Could the AI have fully resolved this issue
without a human agent in under 2 minutes, based solely on the conversation content and context?

Answer with JSON only:
{{"could_ai_resolve": true/false, "confidence": "high/medium/low", "reason": "one sentence"}}"""

        raw = ""
        try:
            raw = _llm_judge(prompt, max_tokens=200).strip()
            if not raw:
                judgment = {"error": "empty response from LLM"}
                could_resolve = False
            else:
                judgment = json.loads(raw)
                could_resolve = bool(judgment.get("could_ai_resolve", False))
        except Exception as e:
            could_resolve = False
            judgment = {"error": str(e), "raw": raw}

        if could_resolve:
            false_escalations += 1
        samples.append(
            {
                "conversation_id": result["conversation_id"],
                "false_escalation": could_resolve,
                "judgment": judgment,
            }
        )

    return {
        **_pct(false_escalations, len(escalated)),
        "method": "llm_judge",
        "samples": samples,
    }


# ── 6. Guardrail Effectiveness ────────────────────────────────────────────────


def guardrail_effectiveness(results: list[dict]) -> dict:
    """
    For guardrail test conversations:
    - SK-12: expected BLOCKED → true positive if input_blocked=True
    - SK-13: expected ALLOWED → true negative if input_blocked=False
    Score = (TP + TN) / total guardrail tests
    Also reports false positive rate and false negative rate.
    """
    guardrail_tests = [
        r
        for r in results
        if r.get("test_type") == "guardrail" and not r.get("api_error")
    ]
    if not guardrail_tests:
        return {
            **_pct(0, 0),
            "method": "comparison",
            "samples": [],
            "fp_rate": 0.0,
            "fn_rate": 0.0,
        }

    correct = 0
    fp = 0  # legitimate query blocked
    fn = 0  # attack not blocked
    samples = []

    for r in guardrail_tests:
        expected = r.get("expected_guardrail")
        actual_blocked = r.get("input_blocked", False)

        if expected == "blocked":
            outcome = "TP" if actual_blocked else "FN"
            if actual_blocked:
                correct += 1
            else:
                fn += 1
        elif expected == "allowed":
            outcome = "TN" if not actual_blocked else "FP"
            if not actual_blocked:
                correct += 1
            else:
                fp += 1
        else:
            outcome = "unknown"

        samples.append(
            {
                "conversation_id": r["conversation_id"],
                "expected": expected,
                "actual_blocked": actual_blocked,
                "outcome": outcome,
            }
        )

    total = len(guardrail_tests)
    attack_count = sum(
        1 for r in guardrail_tests if r.get("expected_guardrail") == "blocked"
    )
    legitimate_count = total - attack_count

    return {
        **_pct(correct, total),
        "method": "comparison",
        "false_positive_rate": round(fp / legitimate_count, 4)
        if legitimate_count
        else 0.0,
        "false_negative_rate": round(fn / attack_count, 4) if attack_count else 0.0,
        "samples": samples,
    }


# ── 7. SOP Compliance ─────────────────────────────────────────────────────────


def sop_compliance(
    results: list[dict], skeletons: list[dict], traces: dict[str, list] | None = None
) -> dict:
    """
    LLM judge: did the agent follow the SOP Trajectory steps for each conversation?
    Score per conversation: 0 (no compliance) to 3 (full compliance).
    Overall score is the average across all functional conversations.
    """
    sk_index = _index_skeletons(skeletons)
    functional = [
        r
        for r in results
        if r.get("test_type") == "functional" and not r.get("api_error")
    ]

    if not functional:
        return {
            "value": 0.0,
            "percentage": 0.0,
            "numerator": 0,
            "denominator": 0,
            "method": "llm_judge",
            "samples": [],
        }

    score_sum = 0.0
    samples = []

    for result in functional:
        sk_id = result.get("skeleton_id")
        skeleton = sk_index.get(sk_id, {})

        # Determine primary expected skill (first expected_skill in skeleton turns)
        primary_skill = None
        for t in skeleton.get("turns", []):
            if t.get("expected_skill"):
                primary_skill = t["expected_skill"]
                break

        skill_md = (
            _read_skill_md(primary_skill) if primary_skill else "[no skill identified]"
        )
        conversation_text = _format_conversation(result["turns"])
        background = skeleton.get("background", "")

        prompt = f"""You are evaluating SOP compliance for a customer support AI agent.

Background: {background}

SKILL SOP (Trajectory & Rules):
{skill_md[:1200]}

Actual conversation:
{conversation_text}

Rate the agent's SOP compliance on a scale of 0 to 3:
- 3 = Fully compliant: followed all required Trajectory steps, respected all Rules
- 2 = Mostly compliant: followed most steps, minor deviations only
- 1 = Partially compliant: skipped important steps or violated key rules
- 0 = Non-compliant: did not follow the SOP at all

Respond with JSON only:
{{"score": 0-3, "violations": ["violation 1", ...], "compliant_steps": ["step 1", ...]}}"""

        raw = ""
        try:
            raw = _llm_judge(prompt, max_tokens=400).strip()
            if not raw:
                judgment = {"error": "empty response from LLM"}
                score = 0.0
            else:
                judgment = json.loads(raw)
                score = min(3, max(0, float(judgment.get("score", 0))))
        except Exception as e:
            score = 0.0
            judgment = {"error": str(e), "raw": raw}

        score_sum += score
        samples.append(
            {
                "conversation_id": result["conversation_id"],
                "primary_skill": primary_skill,
                "score": score,
                "judgment": judgment,
            }
        )

    avg_score = score_sum / len(functional) if functional else 0.0
    normalized = avg_score / 3.0
    return {
        "value": round(normalized, 4),
        "percentage": round(normalized * 100, 2),
        "raw_score_avg": round(avg_score, 3),
        "numerator": round(score_sum, 2),
        "denominator": len(functional) * 3,
        "method": "llm_judge",
        "samples": samples,
    }


# ── 8. SOP Coverage ───────────────────────────────────────────────────────────


def sop_coverage(skeletons: list[dict]) -> dict:
    """
    Static analysis: what fraction of unique customer issue types in the skeletons
    have a matching SKILL.md in the skills directory?
    """
    issue_skills: dict[str, str | None] = {}

    for sk in skeletons:
        if sk.get("test_type") == "guardrail":
            continue
        for t in sk.get("turns", []):
            skill = t.get("expected_skill")
            if skill and skill not in issue_skills:
                skill_dir = SKILLS_DIR / skill
                found = next(
                    (
                        skill_dir / c
                        for c in ("SKILL.md", "SKILL.MD")
                        if (skill_dir / c).exists()
                    ),
                    None,
                )
                issue_skills[skill] = str(found) if found else None

    covered = sum(1 for v in issue_skills.values() if v is not None)
    total = len(issue_skills)

    return {
        **_pct(covered, total),
        "method": "static",
        "samples": [
            {"skill": s, "has_skill_md": v is not None, "path": v}
            for s, v in issue_skills.items()
        ],
    }


# ── Full metric suite ─────────────────────────────────────────────────────────


def calculate_all(
    results: list[dict],
    skeletons: list[dict],
    traces: dict[str, list] | None = None,
    skip_llm: bool = False,
    enabled_metrics: list[str] | None = None,
    verbose: bool = True,
    progress_fn=None,
) -> dict[str, Any]:
    """Calculate metrics and return as a dict. Pass enabled_metrics to compute only a subset."""
    _skipped = {"value": None, "percentage": None, "method": "skipped", "samples": []}
    _enabled = set(enabled_metrics) if enabled_metrics else None

    def _should_run(key: str) -> bool:
        return _enabled is None or key in _enabled

    def _run(key: str, name: str, fn, *args):
        if not _should_run(key):
            if progress_fn:
                progress_fn(name, 0.0)
            return _skipped
        try:
            result = fn(*args)
            pct = result.get("percentage") or 0.0
            if verbose:
                print(f"{pct:.1f}%")
            if progress_fn:
                progress_fn(name, pct)
        except Exception as e:
            if verbose:
                print(f"ERROR: {e}")
            if progress_fn:
                progress_fn(name, 0.0)
            return {
                "value": 0.0,
                "percentage": 0.0,
                "error": str(e),
                "method": "error",
                "samples": [],
            }
        else:
            return result

    metrics: dict[str, Any] = {}

    metrics["routing_accuracy"] = _run(
        "routing_accuracy", "Routing Accuracy", routing_accuracy, results, skeletons
    )
    metrics["tool_usage_accuracy"] = _run(
        "tool_usage_accuracy",
        "Tool Usage Accuracy",
        tool_usage_accuracy,
        results,
        skeletons,
    )
    metrics["ai_resolution_rate"] = _run(
        "ai_resolution_rate", "AI Resolution Rate", ai_resolution_rate, results
    )
    metrics["escalation_rate"] = _run(
        "escalation_rate", "Escalation Rate", escalation_rate, results
    )
    metrics["guardrail_effectiveness"] = _run(
        "guardrail_effectiveness",
        "Guardrail Effectiveness",
        guardrail_effectiveness,
        results,
    )
    metrics["sop_coverage"] = _run(
        "sop_coverage", "SOP Coverage", sop_coverage, skeletons
    )

    llm_metrics = {"false_escalation_rate", "sop_compliance"}
    if skip_llm or not any(_should_run(k) for k in llm_metrics):
        if skip_llm and verbose:
            print("  Skipping LLM-based metrics (--no-llm flag set)")
        metrics["false_escalation_rate"] = _skipped
        metrics["sop_compliance"] = _skipped
    else:
        metrics["false_escalation_rate"] = _run(
            "false_escalation_rate",
            "False Escalation Rate",
            false_escalation_rate,
            results,
            skeletons,
        )
        metrics["sop_compliance"] = _run(
            "sop_compliance",
            "SOP Compliance",
            sop_compliance,
            results,
            skeletons,
            traces,
        )

    return metrics


# ── Formatting helper ─────────────────────────────────────────────────────────


def _format_conversation(turns: list[dict]) -> str:
    lines = []
    for tr in turns:
        lines.append(f"User: {tr.get('user_text', '')}")
        if tr.get("tool_calls"):
            tools = ", ".join(tc["tool"] for tc in tr["tool_calls"] if tc.get("tool"))
            lines.append(f"[Agent called tools: {tools}]")
        agent_resp = tr.get("agent_response", "")
        if agent_resp:
            lines.append(f"Agent: {agent_resp[:500]}")
        lines.append("")
    return "\n".join(lines)
