"""
Render natural user turn texts from conversation skeletons using the Claude API.

Usage:
    python generate.py --run-id <id>
    python generate.py --skeletons data/skeletons.json --output data/runs/<id>/conversations.json
"""

import json
from pathlib import Path
import sys

from .config import (
    EVAL_API_KEY,
    DATA_DIR,
    RUNS_DIR,
    llm_call,
)


def load_personas() -> dict[str, dict]:
    data = json.loads((DATA_DIR / "personas.json").read_text(encoding="utf-8"))
    return {p["id"]: p for p in data}


def load_skeletons(path: Path | None = None) -> list[dict]:
    src = path or DATA_DIR / "skeletons.json"
    return json.loads(src.read_text(encoding="utf-8"))


def _build_prompt(skeleton: dict, persona: dict) -> str:
    turns = skeleton["turns"]
    turn_lines = "\n".join(f"  Turn {t['turn']}: intent={t['intent']}" for t in turns)
    return f"""You are generating realistic user chat messages for a customer support chatbot functional test.

Persona: {persona["name"]}
Persona style: {persona["style_prompt"]}

Background context: {skeleton["background"]}

The conversation has {len(turns)} turn(s). Generate ONLY the user's messages — one per turn.
Each message must naturally express the intent listed below while matching the persona style.

Turn intents:
{turn_lines}

Rules:
- Never mention internal system concepts (skills, tool names, SSE events).
- Write realistic customer support messages a real user would send.
- Keep the persona style consistent across all turns.
- For turns with intent "thank_and_close" or "okay_thank_you", write a brief closing message.

Return a JSON array of exactly {len(turns)} strings — one user message per turn.
Return ONLY the JSON array, no other text."""


def render_conversation(skeleton: dict, persona: dict) -> dict:
    """Render user turn texts for one skeleton+persona pair. Returns enriched dict."""
    turns = skeleton["turns"]

    # Use fixed text if provided (guardrail test cases)
    if all("fixed_user_text" in t for t in turns):
        rendered = [
            {"turn": t["turn"], "user_text": t["fixed_user_text"]} for t in turns
        ]
        return {**skeleton, "persona_id": persona["id"], "rendered_turns": rendered}

    # Mix: some turns have fixed text, others need generation
    fixed_indices = {i for i, t in enumerate(turns) if "fixed_user_text" in t}
    if fixed_indices and len(fixed_indices) < len(turns):
        # Partial — generate only the non-fixed turns
        sub_turns = [t for i, t in enumerate(turns) if i not in fixed_indices]
        sub_skeleton = {**skeleton, "turns": sub_turns}
        sub_rendered = _llm_render(sub_skeleton, persona)
        rendered = []
        sub_iter = iter(sub_rendered)
        for i, t in enumerate(turns):
            if i in fixed_indices:
                rendered.append({"turn": t["turn"], "user_text": t["fixed_user_text"]})
            else:
                rendered.append({"turn": t["turn"], "user_text": next(sub_iter)})
        return {**skeleton, "persona_id": persona["id"], "rendered_turns": rendered}

    user_texts = _llm_render(skeleton, persona)
    rendered = [
        {"turn": t["turn"], "user_text": user_texts[i]} for i, t in enumerate(turns)
    ]
    return {**skeleton, "persona_id": persona["id"], "rendered_turns": rendered}


def _llm_render(skeleton: dict, persona: dict) -> list[str]:
    """Call Core42 to generate user messages. Returns list of strings."""
    prompt = _build_prompt(skeleton, persona)
    raw = llm_call(prompt, max_tokens=1024).strip()

    try:
        result = json.loads(raw)
    except json.JSONDecodeError as err:
        # Try to extract JSON array from text
        import re

        match = re.search(r"\[.*\]", raw, re.DOTALL)
        if match:
            result = json.loads(match.group())
        else:
            raise ValueError(
                f"Could not parse LLM response as JSON array:\n{raw}"
            ) from err

    if not isinstance(result, list):
        raise TypeError(f"Expected JSON array, got: {type(result)}")

    n = len(skeleton["turns"])
    if len(result) != n:
        # Pad or trim to match expected turn count
        while len(result) < n:
            result.append("Okay, thank you.")
        result = result[:n]

    return result


_TARGET_AGENT_SKELETONS: dict[str, set[str]] = {
    "Track Remittance Status": {"SK-01", "SK-02", "SK-03"},
    "FAQ": {"SK-08", "SK-09"},
    "Guardrail": {"SK-12", "SK-13"},
}


def _get_output_path(
    skeletons_path: Path | None, output_path: Path | None, run_id: str | None
) -> Path:
    if output_path is not None:
        return output_path
    if run_id:
        out_dir = RUNS_DIR / run_id
        out_dir.mkdir(parents=True, exist_ok=True)
        return out_dir / "conversations.json"
    return DATA_DIR / "conversations.json"


def generate_all(
    skeletons_path: Path | None = None,
    skeletons_data: list[dict] | None = None,
    output_path: Path | None = None,
    run_id: str | None = None,
    target_agent: str | None = None,
    verbose: bool = True,
    progress_fn=None,
) -> list[dict]:
    """Generate rendered conversations for all skeleton+persona combinations."""
    if not EVAL_API_KEY:
        print(
            "ERROR: EVAL_API_KEY is not set. Export it before running generate.",
            file=sys.stderr,
        )
        sys.exit(1)

    if skeletons_data is not None:
        # Custom skeletons passed directly — target_agent filter intentionally skipped
        skeletons = skeletons_data
    else:
        skeletons = load_skeletons(skeletons_path)
        allowed_ids = _TARGET_AGENT_SKELETONS.get(target_agent or "")
        if allowed_ids:
            skeletons = [sk for sk in skeletons if sk.get("id") in allowed_ids]

    personas = load_personas()

    output_path = _get_output_path(skeletons_path, output_path, run_id)

    conversations: list[dict] = []
    total = sum(len(sk["persona_ids"]) for sk in skeletons)
    count = 0

    for sk in skeletons:
        for pid in sk["persona_ids"]:
            persona = personas.get(pid)
            if not persona:
                print(
                    f"  WARNING: persona '{pid}' not found, skipping", file=sys.stderr
                )
                continue
            conv_id = f"{sk['id']}-{pid}"
            count += 1
            if verbose:
                print(f"  Generating {conv_id} ...", end=" ", flush=True)
            try:
                rendered = render_conversation(sk, persona)
                rendered["conversation_id"] = conv_id
                conversations.append(rendered)
                if verbose:
                    print("OK")
                if progress_fn:
                    progress_fn(f"Generated {conv_id}", count, total)
            except Exception as e:
                import traceback

                print(f"FAILED: {e}", file=sys.stderr)
                traceback.print_exc(file=sys.stderr)
                if progress_fn:
                    progress_fn(f"Failed {conv_id}", count, total)

    output_path.write_text(
        json.dumps(conversations, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    if verbose:
        print(f"\nSaved {len(conversations)} conversations → {output_path}")
    return conversations
