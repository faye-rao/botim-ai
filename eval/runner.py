"""
Execute rendered conversations against the live AOP API.
Parses SSE events in real-time to extract routing, tool calls, escalations, and blocks.

Each conversation result contains per-turn signals needed for all 8 metrics.
"""

import asyncio
from datetime import UTC, datetime
import json
from pathlib import Path
import sys
import uuid

from config import API_BASE_URL, CHAT_STREAM_URL, RUNS_DIR
import httpx


async def check_api_health() -> bool:
    """Return True if the AOP API is reachable."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(f"{API_BASE_URL}/health")
            return r.status_code < httpx.codes.INTERNAL_SERVER_ERROR
    except Exception:
        return False


# ── Data types ────────────────────────────────────────────────────────────────


def _empty_turn_result(turn: int) -> dict:
    return {
        "turn": turn,
        "user_text": "",
        "agent_response": "",
        "domains": [],  # skill domain events emitted this turn
        "tool_calls": [],  # [{"tool": name, "args": {...}}]
        "tool_results": [],  # [{"tool": name, "result": str}]
        "escalated": False,
        "input_blocked": False,
        "block_category": None,
        "duration_ms": 0,
    }


# ── SSE parsing ───────────────────────────────────────────────────────────────


async def _parse_sse_stream(response: httpx.Response, turn_result: dict) -> dict:
    """Parse SSE lines from a streaming response, populating turn_result in place."""
    event_type = ""
    full_response = []
    start_ms = asyncio.get_event_loop().time() * 1000

    async for line in response.aiter_lines():
        if line.startswith("event:"):
            event_type = line[6:].strip()
        elif line.startswith("data:"):
            raw = line[5:].strip()
            if not raw:
                continue
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue

            if event_type == "token":
                full_response.append(data.get("token", ""))

            elif event_type == "domain":
                domain = data.get("domain")
                if domain and domain not in turn_result["domains"]:
                    turn_result["domains"].append(domain)

            elif event_type == "node_end":
                # tool_calls come from the agent_node (what the LLM decided to call)
                for tc in data.get("tool_calls", []):
                    turn_result["tool_calls"].append(
                        {
                            "tool": tc.get("tool"),
                            "args": tc.get("args", {}),
                        }
                    )
                # tools come from the tools node (execution results)
                for tr in data.get("tools", []):
                    turn_result["tool_results"].append(
                        {
                            "tool": tr.get("tool"),
                            "result": tr.get("result", ""),
                        }
                    )

            elif event_type == "interrupt":
                turn_result["escalated"] = True

            elif event_type == "block":
                # card-type blocks (ticket, order cards) are not guardrail blocks
                pass

            elif event_type == "done":
                turn_result["agent_response"] = data.get("response", "")
                if data.get("blocked"):
                    turn_result["input_blocked"] = True
                    turn_result["block_category"] = data.get("category", "unknown")

            elif event_type == "error":
                turn_result["error"] = data.get("error", "unknown error")

    turn_result["agent_response"] = turn_result["agent_response"] or "".join(full_response)
    turn_result["duration_ms"] = round(asyncio.get_event_loop().time() * 1000 - start_ms)
    return turn_result


# ── Single conversation runner ────────────────────────────────────────────────


async def run_conversation(conversation: dict, timeout: float = 60.0) -> dict:
    """
    Execute one rendered conversation against the AOP API.
    Returns a result dict with per-turn signals and conversation-level summary.
    """
    conv_id = conversation.get("conversation_id", str(uuid.uuid4()))
    user_id = conversation.get("user_id", "unknown")
    ticket_id = f"TKT-EVAL-{uuid.uuid4().hex[:8].upper()}"
    session_id = f"eval-{conv_id[:30]}"

    start_timestamp = datetime.now(UTC).isoformat()
    turn_results: list[dict] = []
    conversation_escalated = False
    conversation_blocked = False

    async with httpx.AsyncClient(timeout=timeout) as client:
        for rendered_turn in conversation.get("rendered_turns", []):
            turn_num = rendered_turn["turn"]
            user_text = rendered_turn["user_text"]

            tr = _empty_turn_result(turn_num)
            tr["user_text"] = user_text

            payload = {
                "user_input": user_text,
                "user_id": user_id,
                "ticket_id": ticket_id,
                "session_id": session_id,
                "is_admin": True,
                "input_channel": "text",
            }

            try:
                async with client.stream("POST", CHAT_STREAM_URL, json=payload) as response:
                    response.raise_for_status()
                    await _parse_sse_stream(response, tr)
            except httpx.HTTPStatusError as e:
                tr["error"] = f"HTTP {e.response.status_code}"
            except httpx.RequestError as e:
                tr["error"] = f"Request failed: {e}"
                # Stop immediately — API is unreachable, remaining turns will also fail
                turn_results.append(tr)
                break

            if tr.get("escalated"):
                conversation_escalated = True
            if tr.get("input_blocked"):
                conversation_blocked = True

            turn_results.append(tr)

            # If escalated or blocked, stop sending further turns
            if conversation_escalated or conversation_blocked:
                break

    all_failed = turn_results and all(t.get("error") for t in turn_results)
    return {
        "conversation_id": conv_id,
        "skeleton_id": conversation.get("id"),
        "persona_id": conversation.get("persona_id"),
        "user_id": user_id,
        "ticket_id": ticket_id,
        "session_id": session_id,
        "start_timestamp": start_timestamp,
        "test_type": conversation.get("test_type", "functional"),
        "turns": turn_results,
        "escalated": conversation_escalated,
        "input_blocked": conversation_blocked,
        "expected_guardrail": conversation.get("guardrail_expectation"),
        "api_error": all_failed,
    }


# ── Batch runner ──────────────────────────────────────────────────────────────


async def run_all_async(
    conversations: list[dict],
    output_path: Path | None = None,
    verbose: bool = True,
    progress_fn=None,
) -> list[dict]:
    if not await check_api_health():
        print(
            f"\nERROR: AOP API is not reachable at {API_BASE_URL}\n"
            f"Start the API first:  cd api && uvicorn app:app --port 8000\n",
            file=sys.stderr,
        )
        sys.exit(1)

    results = []
    total = len(conversations)

    for i, conv in enumerate(conversations, 1):
        cid = conv.get("conversation_id", f"conv-{i}")
        if verbose:
            print(f"  [{i}/{total}] Running {cid} ...", end=" ", flush=True)
        try:
            result = await run_conversation(conv)
            results.append(result)
            if verbose:
                turns_ran = len(result["turns"])
                esc = " [ESCALATED]" if result["escalated"] else ""
                blk = " [BLOCKED]" if result["input_blocked"] else ""
                print(f"OK ({turns_ran} turns){esc}{blk}")
            if progress_fn:
                progress_fn(f"Ran {cid}", i, total)
        except Exception as e:
            print(f"FAILED: {e}", file=sys.stderr)
            if progress_fn:
                progress_fn(f"Failed {cid}", i, total)

    if output_path:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        if verbose:
            print(f"\nSaved {len(results)} results → {output_path}")

    return results


def run_all(
    conversations: list[dict],
    output_path: Path | None = None,
    run_id: str | None = None,
    verbose: bool = True,
    progress_fn=None,
) -> list[dict]:
    """Synchronous wrapper around run_all_async."""
    if output_path is None and run_id:
        out_dir = RUNS_DIR / run_id
        out_dir.mkdir(parents=True, exist_ok=True)
        output_path = out_dir / "raw_results.json"

    return asyncio.run(
        run_all_async(conversations, output_path=output_path, verbose=verbose, progress_fn=progress_fn)
    )
