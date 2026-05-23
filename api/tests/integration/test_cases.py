"""
Showcase Scenario Tests — based on 260330_Showcase_Scenario.xlsx
Uses POST /agent/chat/stream (SSE).

Start server first:
    uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload

Then run:
    python -m api.tests.integration.test_cases
"""

from __future__ import annotations
import asyncio
import json
import uuid

import httpx

BASE_URL = "http://localhost:5001/agent"
TIMEOUT = 60.0

R = "\033[0m"
B = "\033[1m"
D = "\033[2m"
RED = "\033[91m"
GRN = "\033[92m"
YLW = "\033[93m"
BLU = "\033[94m"
MAG = "\033[95m"
CYN = "\033[96m"


def sep(text, ch="━", w=68):
    print(f"\n{CYN}{ch * w}{R}\n  {B}{text}{R}\n{CYN}{ch * w}{R}")


def show_turn(step: int, role: str, text: str, result: dict | None = None):
    if role == "User":
        print(f"\n  {GRN}[{step}] User:{R} {text}")
    else:
        domain = (result or {}).get("domain", "?")
        reply = (result or {}).get("response", "")
        blocked = (result or {}).get("blocked", False)
        label = (
            f"{RED}[BLOCKED]{R}" if blocked else f"{MAG}[{step}] Agent [{domain}]:{R}"
        )
        print(f"\n  {label}")
        for line in reply.split("\n"):
            if line.strip():
                print(f"    {line}")


async def stream_chat(
    client: httpx.AsyncClient,
    user_input: str,
    user_id: str,
    ticket_id: str,
    session_id: str,
) -> dict:
    payload = {
        "user_input": user_input,
        "user_id": user_id,
        "ticket_id": ticket_id,
        "session_id": session_id,
    }
    tokens: list[str] = []
    done_data: dict = {}
    current_event = None

    async with client.stream(
        "POST",
        f"{BASE_URL}/chat/stream",
        json=payload,
        timeout=TIMEOUT,
    ) as r:
        r.raise_for_status()
        async for raw_line in r.aiter_lines():
            line = raw_line.strip()
            if not line:
                current_event = None
                continue
            if line.startswith("event:"):
                current_event = line[len("event:") :].strip()
                continue
            if line.startswith("data:"):
                data_str = line[len("data:") :].strip()
                try:
                    obj = json.loads(data_str)
                except json.JSONDecodeError:
                    continue
                if current_event == "token":
                    tokens.append(obj.get("token", ""))
                elif current_event == "done":
                    done_data = obj
                    assembled = "".join(tokens).strip()
                    if assembled:
                        done_data["response"] = assembled
                elif current_event == "interrupt":
                    done_data["interrupt"] = obj
                    done_data["response"] = obj.get("message", obj.get("question", ""))
                elif current_event == "error":
                    done_data["error"] = obj.get("error", "unknown")
                    done_data["response"] = f"[ERROR] {done_data['error']}"

    return done_data


class Session:
    def __init__(self, user_id: str, label: str):
        self.user_id = user_id
        self.ticket_id = f"{label}-{uuid.uuid4().hex[:6]}"
        self.session_id = uuid.uuid4().hex
        self._step = 0

    async def user(self, client: httpx.AsyncClient, text: str) -> dict:
        self._step += 1
        show_turn(self._step, "User", text)
        result = await stream_chat(
            client, text, self.user_id, self.ticket_id, self.session_id
        )
        self._step += 1
        show_turn(self._step, "AI", "", result)
        return result


# ── Scenarios ──────────────────────────────────────────────────────────────────


async def scenario_1(client: httpx.AsyncClient):
    """
    Scenario 1: FAQ → fuzzy match status tracking → resolution
    Excel steps:
      1. Exchange rate inquiry (FAQ, no ticket)
      2. "where is the $200 I sent yesterday" → fuzzy match TRF-1001
      3. User confirms → agent resolves with Within SLA status
    """
    sep("SCENARIO 1 — FAQ → Status Tracking → Resolution (Fuzzy Match)", "═")
    print(
        f"  {D}Expected: FAQ no ticket, fuzzy match $200 India yesterday → Within SLA close{R}"
    )

    s = Session("u1", "showcase-1")
    try:
        await s.user(
            client, "What is the current exchange rate for sending money to India?"
        )
        await s.user(
            client, "Check where the $200 I transferred to my brother yesterday is."
        )
        await s.user(client, "Yes, that's the one.")
        print(f"\n  {GRN}✅ Scenario 1 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 1 failed: {e}{R}")
        import traceback

        traceback.print_exc()


async def scenario_2(client: httpx.AsyncClient):
    """
    Scenario 2: SLA breach → generate_case_summary → handoff_to_human
    Excel steps:
      1. "money sent a few days ago, not received" → proactive get_recent_transactions
      2. Agent surfaces $500 Egypt transfer (TRF-2001, SLA Breach)
      3. User confirms → SLA breach detected → escalate with summary
    """
    sep("SCENARIO 2 — Smart Escalation: SLA Breach → Human Handoff", "═")
    print(
        f"  {D}Expected: proactive txn lookup → SLA breach → generate_case_summary + handoff_to_human{R}"
    )

    s = Session("u2", "showcase-2")
    try:
        await s.user(
            client,
            "I transferred some money a few days ago, but the receiver hasn't got it. What's going on?",
        )
        await s.user(client, "Yes, check why it hasn't arrived.")
        await s.user(client, "Yes that's correct, the $500 one to Egypt.")
        print(f"\n  {GRN}✅ Scenario 2 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 2 failed: {e}{R}")
        import traceback

        traceback.print_exc()


async def scenario_3(client: httpx.AsyncClient):
    """
    Scenario 3: Name change — fuzzy match → eligibility check (Cash Pickup) → App UI routing
    Excel steps:
      1. "wrong name on India transfer yesterday" → fuzzy match TRF-1001 (Cash Pickup, Within SLA)
      2. Agent confirms eligible, routes to App UI with compliance warning
      3. User confused about "government ID" → agent explains clearly
      4. User confirms understanding
      5. Agent closes
    """
    sep("SCENARIO 3 — Name Change: Fuzzy Match → Eligibility → App UI Routing", "═")
    print(
        f"  {D}Expected: fuzzy match TRF-1001 (Cash Pickup) → eligible → App UI guide{R}"
    )

    s = Session("u1", "showcase-3")
    try:
        await s.user(
            client,
            "I wrote the wrong name for my transfer to India yesterday. Can I change it?",
        )
        await s.user(client, "Yes that's the one, I need to change it to Mehmet Deniz")
        await s.user(client, "Yes, it matches the ID exactly")
        await s.user(
            client,
            "I not understand exactly match government ID. My brother name is Amit. Can just type Amit?",
        )
        await s.user(client, "Acha, samajh gaya. I will do it now.")
        print(f"\n  {GRN}✅ Scenario 3 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 3 failed: {e}{R}")
        import traceback

        traceback.print_exc()


async def run_tests():
    print(f"\n  {D}Target: {BASE_URL}/chat/stream{R}")
    async with httpx.AsyncClient() as client:
        try:
            r = await client.get("http://localhost:5001/", timeout=5)
            print(f"  {GRN}Server: {r.json().get('message', 'ok')}{R}")
        except Exception:
            print(
                f"  {RED}Server not reachable at localhost:5001 — start uvicorn first{R}"
            )
            return

        await scenario_1(client)
        await scenario_2(client)
        await scenario_3(client)

    sep("ALL SHOWCASE TESTS DONE", "═")


if __name__ == "__main__":
    asyncio.run(run_tests())
