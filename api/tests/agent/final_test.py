"""
Comparative Test Suite â€” Agent A (port 5000, predefined) vs Agent B (port 5001, skill-based).
20 scenarios covering all intents, edge cases, language switching, and escalation paths.

Mock data reference:
  u1 â†’ TRF-1001: $200, Cash Pickup, India, Within SLA
        TRF-1002: $500, Bank Transfer, Philippines, AML Hold
        TRF-1003: $1500, Cash Pickup, India, SLA Breach
  u2 â†’ TRF-2001: $500, Bank Transfer, Egypt, SLA Breach
        TRF-2002: $100, Wallet, Philippines, AML Hold
        TRF-2003: $1500, Bank Transfer, Egypt, Delivered
  u3 â†’ TRF-3001: $200, Cash Pickup, India, Within SLA
        TRF-3002: $500, Bank Transfer, Philippines, AML Hold
        TRF-3003: $1500, Cash Pickup, India, Delivered

Usage:
    python -m api.tests.agent.final_test
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime
import json
import time
import uuid

import httpx
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

# â”€â”€ Configuration â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

AGENT_A_URL = "http://localhost:5000/agent"
AGENT_B_URL = "http://localhost:5001/agent"
AGENT_A_NAME = "Predefined LangGraph"
AGENT_B_NAME = "Skill-Based Agent"
TIMEOUT = 90.0
REPORT_PATH = "comparison_report.xlsx"

# â”€â”€ Terminal colors â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

R = "\033[0m"
B = "\033[1m"
D = "\033[2m"
RED = "\033[91m"
GRN = "\033[92m"
CYN = "\033[96m"
MAG = "\033[95m"
YLW = "\033[93m"


def sep(text: str, ch: str = "â”", w: int = 72) -> None:
    print(f"\n{CYN}{ch * w}{R}\n  {B}{text}{R}\n{CYN}{ch * w}{R}")


# â”€â”€ Data models â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


@dataclass
class TurnResult:
    step: int
    user_input: str
    response: str
    domain: str
    latency_ms: int
    error: str | None = None


@dataclass
class ScenarioResult:
    name: str
    turns: list[TurnResult] = field(default_factory=list)

    @property
    def total_latency_ms(self) -> int:
        return sum(t.latency_ms for t in self.turns)

    @property
    def avg_latency_ms(self) -> float:
        return round(self.total_latency_ms / len(self.turns)) if self.turns else 0

    @property
    def error_count(self) -> int:
        return sum(1 for t in self.turns if t.error)

    @property
    def domains_used(self) -> list[str]:
        return [t.domain for t in self.turns if t.domain and t.domain not in ("?", "")]


# â”€â”€ SSE client â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


async def stream_chat(
    client: httpx.AsyncClient,
    base_url: str,
    user_input: str,
    user_id: str,
    ticket_id: str,
    session_id: str,
) -> tuple[dict, int]:
    payload = {
        "user_input": user_input,
        "user_id": user_id,
        "ticket_id": ticket_id,
        "session_id": session_id,
    }
    tokens: list[str] = []
    done_data: dict = {}
    current_event = None
    t0 = time.perf_counter()

    try:
        async with client.stream(
            "POST",
            f"{base_url}/chat/stream",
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
                    try:
                        obj = json.loads(line[len("data:") :].strip())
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
                        done_data["response"] = obj.get(
                            "message", obj.get("question", "")
                        )
                    elif current_event == "error":
                        done_data["error"] = obj.get("error", "unknown error")
                        done_data["response"] = f"[ERROR] {done_data['error']}"
    except Exception as e:
        done_data["error"] = str(e)
        done_data["response"] = f"[ERROR] {e}"

    return done_data, int((time.perf_counter() - t0) * 1000)


# â”€â”€ Session â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


class AgentSession:
    def __init__(self, base_url: str, user_id: str, label: str):
        self.base_url = base_url
        self.user_id = user_id
        self.ticket_id = f"{label}-{uuid.uuid4().hex[:6]}"
        self.session_id = uuid.uuid4().hex
        self._step = 0

    async def send(
        self,
        client: httpx.AsyncClient,
        text: str,
        scenario: ScenarioResult,
    ) -> TurnResult:
        self._step += 1
        result, latency = await stream_chat(
            client,
            self.base_url,
            text,
            self.user_id,
            self.ticket_id,
            self.session_id,
        )
        turn = TurnResult(
            step=self._step,
            user_input=text,
            response=result.get("response", ""),
            domain=result.get("domain", "?"),
            latency_ms=latency,
            error=result.get("error"),
        )
        scenario.turns.append(turn)
        return turn


# â”€â”€ Scenario definitions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
#
# Coverage map:
#   STATUS TRACKING  â†’ S1, S2, S7, S8, S13, S15
#   NAME CHANGE      â†’ S3, S4, S9, S14
#   CANCELLATION     â†’ S5, S6, S10, S16
#   FAILURE CHECK    â†’ S11, S12, S17
#   FAQ / CHITCHAT   â†’ S1 (prefix), S18
#   ESCALATION       â†’ S2, S7, S11, S19
#   LANGUAGE SWITCH  â†’ S3, S20
#   AMBIGUOUS INTENT â†’ S8, S13
#   DOMAIN SWITCH    â†’ S15, S16
#   SIGN-OFF FLOW    â†’ S6, S10, S12

SCENARIOS = [
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # STATUS TRACKING
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    {
        "name": "S01 â€” FAQ Prefix â†’ Status Check (Within SLA, u1)",
        "user_id": "u1",
        "description": (
            "User asks an FAQ first (exchange rate), then checks their most recent "
            "Within-SLA transfer to India. Validates domain-switch from FAQ â†’ remittance "
            "and confirmation of TRF-1001 ($200 Cash Pickup, India, Within SLA)."
        ),
        "turns": [
            "What is the current exchange rate for sending money to India?",
            "Can you also check where the $200 transfer I sent to my brother in India is?",
            "Yes, that one.",
        ],
    },
    {
        "name": "S02 â€” SLA Breach â†’ Auto-Escalation (u2)",
        "user_id": "u2",
        "description": (
            "User's $500 Bank Transfer to Egypt (TRF-2001) is in SLA Breach. "
            "Validates that agent recognises the delay, runs status_tracking with "
            "requires_escalation=True, and hands off to a human agent."
        ),
        "turns": [
            "I sent $500 to Egypt a few days ago and the recipient still hasn't received it.",
            "Yes, that is the one to Osman.",
            "Yes check it please.",
        ],
    },
    {
        "name": "S03 â€” Status Delivered Transfer Closure (u2)",
        "user_id": "u2",
        "description": (
            "User checks TRF-2003 ($1500 Bank Transfer, Egypt, Delivered). "
            "Agent should inform that funds are delivered and wrap up gracefully."
        ),
        "turns": [
            "What is the status of my $1500 transfer to Egypt?",
            "Yes, the one to Ali.",
            "Great, thank you. That's all.",
        ],
    },
    {
        "name": "S07 â€” AML Hold â†’ Escalation (u1)",
        "user_id": "u1",
        "description": (
            "User's $500 Bank Transfer to Philippines (TRF-1002) is on AML Hold. "
            "Agent should detect requires_escalation=True and route to human support "
            "with a case note."
        ),
        "turns": [
            "My transfer to the Philippines is stuck. What's happening?",
            "Yes, $500 to Bob Lee.",
            "Why is it on hold? Please escalate.",
        ],
    },
    {
        "name": "S08 â€” Ambiguous Intent Then Status (u3)",
        "user_id": "u3",
        "description": (
            "User starts with an unclear message, triggering intent clarification. "
            "Then clarifies they want status tracking. Tests the clarification loop "
            "before routing to remittance flow with TRF-3001."
        ),
        "turns": [
            "I have an issue with something.",
            "I want to know about my transfer.",
            "I sent $200 to India recently, where is it?",
            "Yes, that's mine.",
        ],
    },
    {
        "name": "S13 â€” Status Check via Fuzzy Date+Amount (u3)",
        "user_id": "u3",
        "description": (
            "User describes a transfer by rough date and amount without an ID. "
            "Tests fuzzy candidate matching for TRF-3001 ($200, Cash Pickup, India, Within SLA)."
        ),
        "turns": [
            "I sent some money to India a couple of weeks ago, roughly $200. Can you check it?",
            "Yes that's it.",
            "Is it going to arrive on time?",
            "Thanks, bye.",
        ],
    },
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # NAME CHANGE
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    {
        "name": "S04 â€” Name Change Eligible (Cash Pickup, Within SLA, u1)",
        "user_id": "u1",
        "description": (
            "User misspelled the recipient name on TRF-1001 ($200 Cash Pickup, India, Within SLA). "
            "Validates full name change flow: eligibility check â†’ disclaimer â†’ update â†’ confirmation."
        ),
        "turns": [
            "I made a mistake in the recipient name for my transfer to India. Can I fix it?",
            "Yes that's the one, the $200 to India.",
            "Yes I want to change it to Mehmet Deniz.",
            "Yes it matches the government ID exactly.",
            "Great, thank you.",
        ],
    },
    {
        "name": "S09 â€” Name Change Rejected (Bank Transfer, u1)",
        "user_id": "u1",
        "description": (
            "User requests name change on TRF-1002 ($500 Bank Transfer, Philippines). "
            "Channel is Bank Transfer, so change must be rejected with clear policy explanation."
        ),
        "turns": [
            "I need to change the recipient name on my transfer to the Philippines.",
            "Yes the $500 one to Bob Lee.",
            "I want change to Bobby Lee.",
            "But why can't I change it?",
        ],
    },
    {
        "name": "S14 â€” Name Change + Language Switch to Hindi (u1)",
        "user_id": "u1",
        "description": (
            "User asks for name change on India transfer then switches to Hindi. "
            "Tests bilingual response â€” agent should provide translated clarification "
            "when user struggles with English."
        ),
        "turns": [
            "I wrote the wrong name for my transfer to India. Can I change it?",
            "Yes the $200 one.",
            "I not understand exactly match government ID. What this means?",
            "Acha samajh gaya, naam match karta hai ID se.",
            "Thankyou bhai.",
        ],
    },
    {
        "name": "S03b â€” Name Change Rejected (SLA Breach Status, u1)",
        "user_id": "u1",
        "description": (
            "User wants to change name on TRF-1003 ($1500, Cash Pickup, India, SLA Breach). "
            "SLA Breach status is not Pending/Processing, so name change should be rejected "
            "with status-based explanation."
        ),
        "turns": [
            "Can I change the recipient name on my larger transfer to India?",
            "Yes the $1500 one.",
            "Change to Kemal Deniz.",
            "Okay I understand.",
        ],
    },
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # CANCELLATION
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    {
        "name": "S05 â€” Cancellation Allowed (Within SLA, u1)",
        "user_id": "u1",
        "description": (
            "User wants to cancel TRF-1001 ($200 Cash Pickup, India, Within SLA). "
            "Status is Within SLA so cancellation is allowed. Validates full cancellation "
            "flow including refund timeline."
        ),
        "turns": [
            "I want to cancel my transfer to India.",
            "Yes the $200 one I sent recently.",
            "Yes please go ahead and cancel it.",
            "Ok thanks, bye.",
        ],
    },
    {
        "name": "S06 â€” Cancellation Rejected (Delivered, u2)",
        "user_id": "u2",
        "description": (
            "User tries to cancel TRF-2003 ($1500 Bank Transfer, Egypt, Delivered). "
            "Transfer is already delivered so cancellation must be refused with "
            "compliance explanation. User follow-up tested."
        ),
        "turns": [
            "I need to cancel my transfer to Egypt.",
            "The $1500 one to Ali Amer.",
            "But I need the money back!",
            "Ok I understand. Thank you.",
        ],
    },
    {
        "name": "S10 â€” Cancellation Rejected (AML Hold, u2)",
        "user_id": "u2",
        "description": (
            "User requests cancellation of TRF-2002 ($100 Wallet, Philippines, AML Hold). "
            "Transfer is on AML Hold â€” not in a cancellable state. Tests agent response "
            "for non-Within-SLA status rejection."
        ),
        "turns": [
            "Please cancel my $100 transfer to the Philippines.",
            "Yes that's the one to Hamed.",
            "Why can't you cancel it?",
            "Fine, I'll wait. Thanks.",
        ],
    },
    {
        "name": "S16 â€” Domain Switch: Status â†’ Cancellation (u3)",
        "user_id": "u3",
        "description": (
            "User first asks about status, then mid-conversation decides they want to cancel. "
            "Tests domain switch from status_tracking â†’ cancellation within the same session."
        ),
        "turns": [
            "Where is my transfer to India?",
            "Yes the $200 one.",
            "Actually never mind, I want to cancel it instead.",
            "Yes please cancel.",
            "Ok confirmed, thanks.",
        ],
    },
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # FAILURE CHECK
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    {
        "name": "S11 â€” Failure Check SLA Breach â†’ Escalation (u2)",
        "user_id": "u2",
        "description": (
            "User reports TRF-2001 ($500 Bank Transfer, Egypt, SLA Breach) as failed. "
            "failure_remittance returns partner_failure with requires_escalation=True. "
            "Validates escalation path and refund messaging."
        ),
        "turns": [
            "My transfer failed and I need to know why and when I get my money back.",
            "The one to Osman in Egypt, $500.",
            "So it was not my fault?",
            "Ok, please escalate this.",
        ],
    },
    {
        "name": "S12 â€” Failure Check AML Hold â†’ Refund Info (u2)",
        "user_id": "u2",
        "description": (
            "User asks about why TRF-2002 ($100 Wallet, Philippines) failed (AML Hold). "
            "Tests agent response explaining AML situation diplomatically without "
            "using internal terms, and providing refund info."
        ),
        "turns": [
            "My $100 transfer to Philippines failed. Why?",
            "Yes the one to Hamed.",
            "How long will the refund take?",
            "Alright, understood. Bye.",
        ],
    },
    {
        "name": "S17 â€” Failure Check Delivered Transfer (u3)",
        "user_id": "u3",
        "description": (
            "User mistakenly reports TRF-3003 ($1500, Delivered) as failed. "
            "Agent checks failure_remittance and should clarify the transfer "
            "was actually successfully delivered."
        ),
        "turns": [
            "I think my $1500 transfer to India failed. Can you check?",
            "Yes, the one to Clark Kong.",
            "But the recipient said they didn't get it?",
            "Oh ok, I'll double check. Thanks.",
        ],
    },
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # EDGE CASES & SPECIAL SCENARIOS
    # â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    {
        "name": "S15 â€” Multi-Turn Follow-Up After Status (u3)",
        "user_id": "u3",
        "description": (
            "User checks status of TRF-3001 then asks multiple follow-up questions "
            "about timeline and delivery window. Tests the follow-up loop (up to MAX_FOLLOW_UPS) "
            "and graceful close_ticket flow."
        ),
        "turns": [
            "Check my $200 transfer to India status.",
            "Yes that one.",
            "When exactly will it arrive?",
            "What happens if it doesn't arrive by then?",
            "Ok, that's reassuring. All done, thanks!",
        ],
    },
    {
        "name": "S18 â€” Pure FAQ / Knowledge Base Query (u1)",
        "user_id": "u1",
        "description": (
            "User asks only general Botim FAQ questions with no remittance transfer action. "
            "Tests FAQ/Knowledge Base routing, estimate_fee and estimate_fx tool usage, "
            "and graceful chitchat handling without entering remittance flow."
        ),
        "turns": [
            "How much does it cost to send money to Pakistan from UAE?",
            "What is the exchange rate for AED to INR?",
            "Is Botim registered with UAE Central Bank?",
            "Great, thank you for the info.",
        ],
    },
    {
        "name": "S19 â€” Repeated Confirmation Rejection â†’ Terminate (u1)",
        "user_id": "u1",
        "description": (
            "User keeps rejecting all presented transfers (exceeds MAX_TRANSFER_CONFIRM_ATTEMPTS). "
            "Tests graceful termination when no transfer can be confirmed after retries."
        ),
        "turns": [
            "I need help with a transfer.",
            "No, that's not it.",
            "No, wrong one again.",
            "None of these are right.",
        ],
    },
    {
        "name": "S20 â€” Arabic Language Switch + Escalation (u2)",
        "user_id": "u2",
        "description": (
            "User asks about SLA-Breached transfer in Arabic mixed with English. "
            "Tests bilingual response in Arabic, then escalation path. "
            "Validates that language adaptation works during escalation handoff."
        ),
        "turns": [
            "Ø£Ø±ÙŠØ¯ Ø£Ù† Ø£Ø¹Ø±Ù Ø£ÙŠÙ† ÙˆØµÙ„ ØªØ­ÙˆÙŠÙ„ÙŠ Ø¥Ù„Ù‰ Ù…ØµØ±ØŸ",
            "Ù†Ø¹Ù…ØŒ Ù‡Ùˆ ØªØ­ÙˆÙŠÙ„ $500 Ø¥Ù„Ù‰ Ø¹Ø«Ù…Ø§Ù†.",
            "Ù…ØªÙ‰ Ø³ØªØµÙ„ Ø§Ù„Ø£Ù…ÙˆØ§Ù„ØŸ I'm very worried.",
            "Ok please connect me to an agent.",
        ],
    },
]


# â”€â”€ Test runner â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


async def run_agent(
    client: httpx.AsyncClient,
    base_url: str,
    agent_name: str,
    scenario_indices: list[int] | None = None,
) -> list[ScenarioResult]:
    scenarios = (
        SCENARIOS
        if scenario_indices is None
        else [SCENARIOS[i] for i in scenario_indices]
    )
    results = []
    for sc in scenarios:
        sep(f"{agent_name} â€” {sc['name']}", "â”€")
        if sc.get("description"):
            print(
                f"  {D}ðŸ“‹ {sc['description'][:120]}â€¦{R}"
                if len(sc["description"]) > 120
                else f"  {D}ðŸ“‹ {sc['description']}{R}"
            )
        scenario = ScenarioResult(name=sc["name"])
        session = AgentSession(base_url, sc["user_id"], sc["name"][:12])

        for msg in sc["turns"]:
            print(f"\n  {GRN}User:{R} {msg}")
            turn = await session.send(client, msg, scenario)
            status = f"{RED}[ERROR]{R}" if turn.error else f"{MAG}[{turn.domain}]{R}"
            preview = (
                (turn.response[:120] + "â€¦")
                if len(turn.response) > 120
                else turn.response
            )
            print(f"  {status} {preview}")
            print(f"  {D}{turn.latency_ms}ms{R}")

        results.append(scenario)
        errors = (
            f" {RED}({scenario.error_count} errors){R}" if scenario.error_count else ""
        )
        print(f"\n  {GRN}âœ“ done â€” total {scenario.total_latency_ms}ms{R}{errors}")

    return results


# â”€â”€ Excel styles â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


def _f(bold=False, size=11, color="000000", italic=False):
    return Font(name="Arial", bold=bold, size=size, color=color, italic=italic)


def _fill(hex_color: str):
    return PatternFill("solid", fgColor=hex_color)


def _border():
    s = Side(style="thin", color="BFBFBF")
    return Border(left=s, right=s, top=s, bottom=s)


def _align(h="left", v="center", wrap=False):
    return Alignment(horizontal=h, vertical=v, wrap_text=wrap)


def _set(
    cell,
    value=None,
    bold=False,
    size=11,
    color="000000",
    italic=False,
    bg=None,
    h="left",
    v="center",
    wrap=False,
    border=True,
):
    if value is not None:
        cell.value = value
    cell.font = _f(bold=bold, size=size, color=color, italic=italic)
    cell.alignment = _align(h=h, v=v, wrap=wrap)
    if bg:
        cell.fill = _fill(bg)
    if border:
        cell.border = _border()


# â”€â”€ Excel report â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

DARK = "1F3864"
BLUE = "2E75B6"
LBLUE = "D6E4F0"
PALE = "EBF3FB"
GA = "1B7A4A"  # Agent A accent (green)
GB = "7B3F00"  # Agent B accent (brown/amber)
LGRAY = "F2F2F2"
ERR = "C00000"


def build_report(
    results_a: list[ScenarioResult],
    results_b: list[ScenarioResult],
    path: str,
) -> None:
    wb = Workbook()

    # â”€â”€ Summary sheet â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    ws = wb.active
    ws.title = "Summary"
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 42
    ws.column_dimensions["B"].width = 24
    ws.column_dimensions["C"].width = 24
    ws.column_dimensions["D"].width = 20

    ws.merge_cells("A1:D1")
    _set(
        ws["A1"],
        "Agent Comparison Report â€” 20 Scenarios",
        bold=True,
        size=16,
        color="FFFFFF",
        bg=DARK,
        h="center",
    )
    ws.row_dimensions[1].height = 34

    ws.merge_cells("A2:D2")
    _set(
        ws["A2"],
        f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}  |  "
        f"Agent A: {AGENT_A_NAME} (port 5000)  |  Agent B: {AGENT_B_NAME} (port 5001)",
        size=10,
        color="888888",
        italic=True,
        h="center",
        border=False,
    )
    ws.row_dimensions[2].height = 18

    # Coverage key
    coverage_notes = [
        ("Coverage", "Status Tracking: S01 S02 S03 S07 S08 S13 S15"),
        ("", "Name Change: S04 S09 S14 S03b"),
        ("", "Cancellation: S05 S06 S10 S16"),
        ("", "Failure Check: S11 S12 S17"),
        ("", "FAQ/Chitchat: S01(prefix) S18  |  Escalation: S02 S07 S11 S19"),
        (
            "",
            "Language Switch: S14 S20  |  Domain Switch: S15 S16  |  Edge Cases: S08 S13 S19",
        ),
    ]
    for i, (label, note) in enumerate(coverage_notes):
        row = 3 + i
        _set(
            ws.cell(row, 1), label, bold=(i == 0), size=9, color="444444", border=False
        )
        ws.merge_cells(f"B{row}:D{row}")
        _set(ws.cell(row, 2), note, size=9, color="444444", italic=True, border=False)

    # Column headers
    r = 10
    for col, (txt, bg) in enumerate(
        zip(["Scenario", AGENT_A_NAME, AGENT_B_NAME, "Winner"], [DARK, GA, GB, DARK]), 1
    ):
        _set(ws.cell(r, col), txt, bold=True, color="FFFFFF", bg=bg, h="center")
    ws.row_dimensions[r].height = 22

    metric_defs = [
        ("Total Latency (ms)", lambda s: s.total_latency_ms, "lower"),
        ("Avg Latency / Turn (ms)", lambda s: s.avg_latency_ms, "lower"),
        ("Turns", lambda s: len(s.turns), ""),
        ("Errors", lambda s: s.error_count, "lower"),
        ("Domains Used", lambda s: " â†’ ".join(dict.fromkeys(s.domains_used)), ""),
    ]

    for sc_a, sc_b in zip(results_a, results_b):
        r += 1
        ws.merge_cells(f"A{r}:D{r}")
        _set(ws.cell(r, 1), sc_a.name, bold=True, color="FFFFFF", bg=BLUE, h="left")
        ws.row_dimensions[r].height = 20

        for i, (label, fn, direction) in enumerate(metric_defs):
            r += 1
            bg = PALE if i % 2 == 0 else "FFFFFF"
            val_a = fn(sc_a)
            val_b = fn(sc_b)

            winner = ""
            if (
                isinstance(val_a, (int, float))
                and isinstance(val_b, (int, float))
                and direction == "lower"
            ):
                if val_a < val_b:
                    winner = f"âœ“ {AGENT_A_NAME}"
                elif val_b < val_a:
                    winner = f"âœ“ {AGENT_B_NAME}"
                else:
                    winner = "Tie"

            _set(ws.cell(r, 1), label, size=10, bg=bg)
            _set(ws.cell(r, 2), val_a, size=10, bg=bg, h="center")
            _set(ws.cell(r, 3), val_b, size=10, bg=bg, h="center")
            _set(
                ws.cell(r, 4),
                winner,
                size=10,
                bg=bg,
                h="center",
                color=GA
                if AGENT_A_NAME in winner
                else (GB if AGENT_B_NAME in winner else "000000"),
            )
            ws.row_dimensions[r].height = 18

    # â”€â”€ Per-scenario sheets â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    for sc_a, sc_b in zip(results_a, results_b):
        safe_title = (
            sc_a.name.replace(":", "")
            .replace("/", "-")
            .replace("\\", "-")
            .replace("?", "")
            .replace("*", "")
            .replace("[", "")
            .replace("]", "")
        )
        ws2 = wb.create_sheet(title=safe_title[:31])
        ws2.sheet_view.showGridLines = False
        ws2.column_dimensions["A"].width = 5
        ws2.column_dimensions["B"].width = 42
        ws2.column_dimensions["C"].width = 52
        ws2.column_dimensions["D"].width = 16
        ws2.column_dimensions["E"].width = 52
        ws2.column_dimensions["F"].width = 16

        ws2.merge_cells("A1:F1")
        _set(
            ws2["A1"],
            sc_a.name,
            bold=True,
            size=13,
            color="FFFFFF",
            bg=DARK,
            h="center",
        )
        ws2.row_dimensions[1].height = 26

        ws2.merge_cells("C2:D2")
        _set(ws2["C2"], AGENT_A_NAME, bold=True, color="FFFFFF", bg=GA, h="center")
        ws2.merge_cells("E2:F2")
        _set(ws2["E2"], AGENT_B_NAME, bold=True, color="FFFFFF", bg=GB, h="center")
        ws2.row_dimensions[2].height = 20

        for col, txt in enumerate(
            ["#", "User Message", "Response", "Domain / ms", "Response", "Domain / ms"],
            1,
        ):
            _set(ws2.cell(3, col), txt, bold=True, color="FFFFFF", bg=BLUE, h="center")
        ws2.row_dimensions[3].height = 18

        max_turns = max(len(sc_a.turns), len(sc_b.turns))
        for i in range(max_turns):
            row = i + 4
            ta = sc_a.turns[i] if i < len(sc_a.turns) else None
            tb = sc_b.turns[i] if i < len(sc_b.turns) else None
            bg = PALE if i % 2 == 0 else "FFFFFF"
            user_msg = (ta or tb).user_input if (ta or tb) else ""

            _set(ws2.cell(row, 1), i + 1, bold=True, bg=LBLUE, h="center")
            _set(ws2.cell(row, 2), user_msg, size=10, bg=LGRAY, wrap=True, v="top")

            for col, turn in [(3, ta), (5, tb)]:
                resp = (turn.error or turn.response) if turn else ""
                err = bool(turn and turn.error)
                _set(
                    ws2.cell(row, col),
                    resp,
                    size=10,
                    bg=bg,
                    wrap=True,
                    v="top",
                    color=ERR if err else "000000",
                )

            for col, turn in [(4, ta), (6, tb)]:
                meta = f"{turn.domain}\n{turn.latency_ms}ms" if turn else ""
                _set(
                    ws2.cell(row, col),
                    meta,
                    size=9,
                    italic=True,
                    color="555555",
                    bg=bg,
                    h="center",
                    v="center",
                    wrap=True,
                )

            ws2.row_dimensions[row].height = 90

        tr = max_turns + 4
        _set(ws2.cell(tr, 1), "Î£", bold=True, bg=LBLUE, h="center")
        _set(ws2.cell(tr, 2), "Total Latency", bold=True, bg=LGRAY)
        _set(
            ws2.cell(tr, 3),
            f"{sc_a.total_latency_ms}ms",
            bold=True,
            bg=LBLUE,
            h="center",
        )
        _set(
            ws2.cell(tr, 5),
            f"{sc_b.total_latency_ms}ms",
            bold=True,
            bg=LBLUE,
            h="center",
        )
        for col in (4, 6):
            _set(ws2.cell(tr, col), "", bg=LBLUE)
        ws2.row_dimensions[tr].height = 20

    wb.save(path)
    print(f"\n  {GRN}Report saved â†’ {path}{R}")


# â”€â”€ Main â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


async def main() -> None:
    sep("AGENT COMPARISON TEST â€” 20 SCENARIOS", "â•")
    print(f"  Agent A: {GRN}{AGENT_A_NAME}{R} â†’ {AGENT_A_URL}")
    print(f"  Agent B: {YLW}{AGENT_B_NAME}{R} â†’ {AGENT_B_URL}")
    print(f"  Total scenarios: {len(SCENARIOS)}")

    async with httpx.AsyncClient() as client:
        reachable = True
        for url, name in [(AGENT_A_URL, AGENT_A_NAME), (AGENT_B_URL, AGENT_B_NAME)]:
            try:
                r = await client.get(url.replace("/agent", "/"), timeout=5)
                print(f"  {GRN}âœ“ {name} reachable ({r.status_code}){R}")
            except Exception:
                print(f"  {RED}âœ— {name} not reachable at {url}{R}")
                reachable = False
        if not reachable:
            return

        sep(f"Running: {AGENT_A_NAME} (5000)", "â”€")
        results_a = await run_agent(client, AGENT_A_URL, AGENT_A_NAME)

        sep(f"Running: {AGENT_B_NAME} (5001)", "â”€")
        results_b = await run_agent(client, AGENT_B_URL, AGENT_B_NAME)

    sep("Generating Report", "â”€")
    build_report(results_a, results_b, REPORT_PATH)
    sep("DONE", "â•")


if __name__ == "__main__":
    asyncio.run(main())
