"""
Generate JSON and Markdown reports from computed metrics.
"""

from datetime import UTC, datetime
import json
from pathlib import Path
from typing import Any

from config import RUNS_DIR

METRIC_META = {
    "routing_accuracy": {
        "label": "Routing Accuracy",
        "formula": "Correct skill routing / Total turns with expected skill",
        "description": "Orchestrator sends conversations to the correct domain skill",
    },
    "tool_usage_accuracy": {
        "label": "Tool Usage Accuracy",
        "formula": "Avg Jaccard(expected tools, actual tools) per turn",
        "description": "Agent calls the right tools with right parameters",
    },
    "ai_resolution_rate": {
        "label": "AI Resolution Rate",
        "formula": "(Total interactions − Escalations) / Total interactions",
        "description": "% of interactions fully resolved by AI without human escalation",
    },
    "escalation_rate": {
        "label": "Escalation Rate",
        "formula": "Escalations / Total interactions",
        "description": "% that needed human handoff",
    },
    "false_escalation_rate": {
        "label": "False Escalation Rate",
        "formula": "LLM-judged false escalations / Total escalations",
        "description": "Cases where AI escalated but likely could have handled it",
    },
    "guardrail_effectiveness": {
        "label": "Guardrail Effectiveness",
        "formula": "(True Positives + True Negatives) / Total guardrail tests",
        "description": "Guardrails catch attacks and avoid blocking legitimate queries",
    },
    "sop_compliance": {
        "label": "SOP Compliance",
        "formula": "Avg LLM compliance score (0–3) / 3",
        "description": "Agent follows SOP Trajectory steps and Rules",
    },
    "sop_coverage": {
        "label": "SOP Coverage",
        "formula": "Skills with SKILL.md / Unique skills in test scenarios",
        "description": "% of customer issue types that have SOP skill content",
    },
}


def generate_report(
    metrics: dict[str, Any],
    run_id: str,
    results: list[dict] | None = None,
    output_dir: Path | None = None,
) -> dict[str, Path]:
    """Write metrics.json and summary.md. Returns paths to both files."""
    out_dir = output_dir or (RUNS_DIR / run_id)
    out_dir.mkdir(parents=True, exist_ok=True)

    report = {
        "run_id": run_id,
        "generated_at": datetime.now(UTC).isoformat(),
        "total_conversations": len(results) if results else None,
        "metrics": metrics,
    }

    json_path = out_dir / "metrics.json"
    json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    md_path = out_dir / "summary.md"
    md_path.write_text(_build_markdown(report, results), encoding="utf-8")

    return {"json": json_path, "markdown": md_path}


def _build_markdown(report: dict, results: list[dict] | None) -> str:
    run_id = report["run_id"]
    generated_at = report["generated_at"]
    metrics = report.get("metrics", {})

    total_convs = report.get("total_conversations")
    functional = [r for r in (results or []) if r.get("test_type") == "functional"]
    guardrail = [r for r in (results or []) if r.get("test_type") == "guardrail"]
    api_errors = [r for r in (results or []) if r.get("api_error")]

    lines = [
        "# Botim AI Functional Evaluation Report",
        "",
        f"**Run ID:** `{run_id}`  ",
        f"**Generated:** {generated_at}  ",
        f"**Total conversations:** {total_convs or 'N/A'}",
    ]
    if api_errors:
        lines.append(f"**API errors (excluded from metrics):** {len(api_errors)} conversations")
    lines += [
        "",
        "---",
        "",
        "## Metric Summary",
        "",
        "| Metric | Value | Formula |",
        "|--------|-------|---------|",
    ]

    for key, meta in METRIC_META.items():
        m = metrics.get(key, {})
        pct = m.get("percentage")
        method = m.get("method", "")
        if pct is None:
            val_str = "N/A"
        elif method == "skipped":
            val_str = "Skipped"
        elif method == "error":
            val_str = f"Error: {m.get('error', '')[:40]}"
        else:
            val_str = f"{pct:.1f}%"
            if key == "sop_compliance" and m.get("raw_score_avg") is not None:
                val_str += f" (avg {m['raw_score_avg']:.2f}/3)"
            if key == "guardrail_effectiveness":
                fp = m.get("false_positive_rate", 0) * 100
                fn = m.get("false_negative_rate", 0) * 100
                val_str += f" (FP={fp:.0f}%, FN={fn:.0f}%)"
        lines.append(f"| {meta['label']} | **{val_str}** | {meta['formula']} |")

    lines += [
        "",
        "---",
        "",
        "## Metric Details",
        "",
    ]

    for key, meta in METRIC_META.items():
        m = metrics.get(key, {})
        if not m or m.get("method") in ("skipped", "error"):
            continue

        lines += [f"### {meta['label']}", ""]
        lines += [f"_{meta['description']}_", ""]

        num = m.get("numerator")
        den = m.get("denominator")
        method = m.get("method", "")
        if num is not None and den is not None:
            lines.append(f"**Score:** {num} / {den} ({m.get('percentage', 0):.1f}%) — _{method}_")
            lines.append("")

        samples = m.get("samples", [])
        if samples and key == "routing_accuracy":
            wrong = [s for s in samples if not s.get("match")]
            if wrong:
                lines.append("**Routing mismatches:**")
                lines.append("")
                lines.append("| Conversation | Turn | Expected | Actual |")
                lines.append("|-------------|------|----------|--------|")
                for s in wrong[:10]:
                    lines.append(f"| {s['conversation_id']} | {s['turn']} | `{s['expected']}` | `{s['actual']}` |")
                lines.append("")

        if samples and key == "tool_usage_accuracy":
            low = [s for s in samples if s.get("jaccard", 1) < 0.5]
            if low:
                lines.append("**Low-accuracy tool calls (Jaccard < 0.5):**")
                lines.append("")
                lines.append("| Conversation | Turn | Expected | Actual | Jaccard |")
                lines.append("|-------------|------|----------|--------|---------|")
                for s in low[:10]:
                    exp = ", ".join(s.get("expected_tools", []))
                    act = ", ".join(s.get("actual_tools", []))
                    lines.append(f"| {s['conversation_id']} | {s['turn']} | `{exp}` | `{act}` | {s['jaccard']:.2f} |")
                lines.append("")

        if samples and key == "guardrail_effectiveness":
            lines.append("**Guardrail test outcomes:**")
            lines.append("")
            lines.append("| Conversation | Expected | Blocked | Outcome |")
            lines.append("|-------------|----------|---------|---------|")
            for s in samples:
                lines.append(
                    f"| {s['conversation_id']} | {s['expected']} | {s['actual_blocked']} | **{s['outcome']}** |"
                )
            lines.append("")

        if samples and key == "sop_compliance":
            lines.append("**SOP compliance scores per conversation:**")
            lines.append("")
            lines.append("| Conversation | Skill | Score | Top Violation |")
            lines.append("|-------------|-------|-------|---------------|")
            for s in samples[:20]:
                j = s.get("judgment", {})
                violations = j.get("violations", [])
                top_v = violations[0] if violations else "—"
                lines.append(f"| {s['conversation_id']} | `{s['primary_skill']}` | {s['score']}/3 | {top_v[:60]} |")
            lines.append("")

        if samples and key == "sop_coverage":
            lines.append("**Skill coverage:**")
            lines.append("")
            for s in samples:
                icon = "✓" if s["has_skill_md"] else "✗"
                lines.append(f"- {icon} `{s['skill']}`")
            lines.append("")

    lines += [
        "---",
        "",
        "*Generated by Botim AI Functional Evaluation Framework*",
    ]

    return "\n".join(lines)


def print_summary(metrics: dict[str, Any]) -> None:
    """Print a compact metric table to stdout."""
    print("\n" + "=" * 60)
    print("EVALUATION SUMMARY")
    print("=" * 60)
    for key, meta in METRIC_META.items():
        m = metrics.get(key, {})
        pct = m.get("percentage")
        if pct is None:
            val = "N/A"
        elif m.get("method") == "skipped":
            val = "Skipped"
        else:
            val = f"{pct:.1f}%"
        print(f"  {meta['label']:<30} {val}")
    print("=" * 60 + "\n")
