"""
Comparative showcase test — Agent A (port 5000) vs Agent B (port 5001).
Runs the same 3 scenarios against both agents and generates an Excel report.

Usage:
    python test_compare.py
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

import httpx
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

# ── Configuration ──────────────────────────────────────────────────────────────

AGENT_A_URL  = "http://localhost:5000/agent"
AGENT_B_URL  = "http://localhost:5001/agent"
AGENT_A_NAME = "Predefined LangGraph"
AGENT_B_NAME = "Skill-Based Agent"
TIMEOUT      = 60.0
REPORT_PATH  = "comparison_report.xlsx"

# ── Terminal colors ────────────────────────────────────────────────────────────

R = "\033[0m"; B = "\033[1m"; D = "\033[2m"
RED = "\033[91m"; GRN = "\033[92m"; CYN = "\033[96m"; MAG = "\033[95m"


def sep(text: str, ch: str = "━", w: int = 68) -> None:
    print(f"\n{CYN}{ch*w}{R}\n  {B}{text}{R}\n{CYN}{ch*w}{R}")


# ── Data models ────────────────────────────────────────────────────────────────

@dataclass
class TurnResult:
    step: int
    user_input: str
    response: str
    domain: str
    latency_ms: int
    error: Optional[str] = None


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


# ── SSE client ─────────────────────────────────────────────────────────────────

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
            "POST", f"{base_url}/chat/stream",
            json=payload, timeout=TIMEOUT,
        ) as r:
            r.raise_for_status()
            async for raw_line in r.aiter_lines():
                line = raw_line.strip()
                if not line:
                    current_event = None
                    continue
                if line.startswith("event:"):
                    current_event = line[len("event:"):].strip()
                    continue
                if line.startswith("data:"):
                    try:
                        obj = json.loads(line[len("data:"):].strip())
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
                        done_data["response"] = obj.get("message", obj.get("question", ""))
                    elif current_event == "error":
                        done_data["error"] = obj.get("error", "unknown error")
                        done_data["response"] = f"[ERROR] {done_data['error']}"
    except Exception as e:
        done_data["error"] = str(e)
        done_data["response"] = f"[ERROR] {e}"

    return done_data, int((time.perf_counter() - t0) * 1000)


# ── Session ────────────────────────────────────────────────────────────────────

class AgentSession:
    def __init__(self, base_url: str, user_id: str, label: str):
        self.base_url   = base_url
        self.user_id    = user_id
        self.ticket_id  = f"{label}-{uuid.uuid4().hex[:6]}"
        self.session_id = uuid.uuid4().hex
        self._step      = 0

    async def send(
        self,
        client: httpx.AsyncClient,
        text: str,
        scenario: ScenarioResult,
    ) -> TurnResult:
        self._step += 1
        result, latency = await stream_chat(
            client, self.base_url, text,
            self.user_id, self.ticket_id, self.session_id,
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


# ── Scenario definitions ───────────────────────────────────────────────────────

SCENARIOS = [
    {
        "name": "S1 — FAQ → Status Tracking (Fuzzy Match)",
        "user_id": "u1",
        "turns": [
            "What is the current exchange rate for sending money to India?",
            "Check where the $200 I transferred to my brother yesterday is.",
            "Yes, that's the one.",
        ],
    },
    {
        "name": "S2 — Smart Escalation: SLA Breach → Handoff",
        "user_id": "u2",
        "turns": [
            "I transferred some money a few days ago, but the receiver hasn't got it. What's going on?",
            "Yes, check why it hasn't arrived.",
            "Yes that's correct, the $500 one to Egypt.",
        ],
    },
    {
        "name": "S3 — Name Change + Language Switch (Hindi)",
        "user_id": "u1",
        "turns": [
            "I wrote the wrong name for my transfer to India yesterday. Can I change it?",
            "Yes that's the one, I need to change it to Mehmet Deniz",
            "Yes, it matches the ID exactly",
            "I not understand exactly match government ID. My brother name is Amit. Can just type Amit?",
            "Acha, samajh gaya. I will do it now.",
        ],
    },
]


# ── Test runner ────────────────────────────────────────────────────────────────

async def run_agent(
    client: httpx.AsyncClient,
    base_url: str,
    agent_name: str,
) -> list[ScenarioResult]:
    results = []
    for sc in SCENARIOS:
        sep(f"{agent_name} — {sc['name']}", "─")
        scenario = ScenarioResult(name=sc["name"])
        session  = AgentSession(base_url, sc["user_id"], sc["name"][:12])

        for msg in sc["turns"]:
            print(f"\n  {GRN}User:{R} {msg}")
            turn = await session.send(client, msg, scenario)
            status = f"{RED}[ERROR]{R}" if turn.error else f"{MAG}[{turn.domain}]{R}"
            preview = (turn.response[:100] + "…") if len(turn.response) > 100 else turn.response
            print(f"  {status} {preview}")
            print(f"  {D}{turn.latency_ms}ms{R}")

        results.append(scenario)
        print(f"\n  {GRN}✓ done — total {scenario.total_latency_ms}ms{R}")

    return results


# ── Excel styles ───────────────────────────────────────────────────────────────

def _f(bold=False, size=11, color="000000", italic=False):
    return Font(name="Arial", bold=bold, size=size, color=color, italic=italic)

def _fill(hex_color: str):
    return PatternFill("solid", fgColor=hex_color)

def _border():
    s = Side(style="thin", color="BFBFBF")
    return Border(left=s, right=s, top=s, bottom=s)

def _align(h="left", v="center", wrap=False):
    return Alignment(horizontal=h, vertical=v, wrap_text=wrap)

def _set(cell, value=None, bold=False, size=11, color="000000", italic=False,
         bg=None, h="left", v="center", wrap=False, border=True):
    if value is not None:
        cell.value = value
    cell.font      = _f(bold=bold, size=size, color=color, italic=italic)
    cell.alignment = _align(h=h, v=v, wrap=wrap)
    if bg:
        cell.fill = _fill(bg)
    if border:
        cell.border = _border()


# ── Excel report ───────────────────────────────────────────────────────────────

DARK  = "1F3864"
BLUE  = "2E75B6"
LBLUE = "D6E4F0"
PALE  = "EBF3FB"
GA    = "1B7A4A"   # Agent A accent (green)
GB    = "7B3F00"   # Agent B accent (brown)
LGRAY = "F2F2F2"
ERR   = "C00000"


def build_report(
    results_a: list[ScenarioResult],
    results_b: list[ScenarioResult],
    path: str,
) -> None:
    wb = Workbook()

    # ── Summary sheet ─────────────────────────────────────────────────────────
    ws = wb.active
    ws.title = "Summary"
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 38
    ws.column_dimensions["B"].width = 24
    ws.column_dimensions["C"].width = 24
    ws.column_dimensions["D"].width = 20

    ws.merge_cells("A1:D1")
    _set(ws["A1"], "Agent Comparison Report", bold=True, size=16,
         color="FFFFFF", bg=DARK, h="center")
    ws.row_dimensions[1].height = 32

    ws.merge_cells("A2:D2")
    _set(ws["A2"], f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
         size=10, color="888888", italic=True, h="center", border=False)
    ws.row_dimensions[2].height = 16

    # Column headers
    r = 4
    for col, (txt, bg) in enumerate(
        zip(["Scenario / Metric", AGENT_A_NAME, AGENT_B_NAME, "Winner"],
            [DARK, GA, GB, DARK]), 1
    ):
        _set(ws.cell(r, col), txt, bold=True, color="FFFFFF", bg=bg, h="center")
    ws.row_dimensions[r].height = 22

    metric_defs = [
        ("Total Latency (ms)",      lambda s: s.total_latency_ms,     "lower"),
        ("Avg Latency / Turn (ms)", lambda s: s.avg_latency_ms,       "lower"),
        ("Turns",                   lambda s: len(s.turns),            ""),
        ("Errors",                  lambda s: s.error_count,           "lower"),
        ("Domains Used",            lambda s: " → ".join(dict.fromkeys(s.domains_used)), ""),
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
            if isinstance(val_a, (int, float)) and isinstance(val_b, (int, float)):
                if direction == "lower":
                    if val_a < val_b:   winner = f"✓ {AGENT_A_NAME}"
                    elif val_b < val_a: winner = f"✓ {AGENT_B_NAME}"
                    else:               winner = "Tie"

            _set(ws.cell(r, 1), label, size=10, bg=bg)
            _set(ws.cell(r, 2), val_a, size=10, bg=bg, h="center")
            _set(ws.cell(r, 3), val_b, size=10, bg=bg, h="center")
            _set(ws.cell(r, 4), winner, size=10, bg=bg, h="center",
                 color=GA if AGENT_A_NAME in winner else (GB if AGENT_B_NAME in winner else "000000"))
            ws.row_dimensions[r].height = 18

    # ── Per-scenario sheets ───────────────────────────────────────────────────
    for sc_a, sc_b in zip(results_a, results_b):
        # Excel sheet titles cannot contain: : \ / ? * [ ]
        safe_title = sc_a.name.replace(":", "").replace("/", "-").replace("\\", "-")
        safe_title = safe_title.replace("?", "").replace("*", "").replace("[", "").replace("]", "")
        ws2 = wb.create_sheet(title=safe_title[:31])
        ws2.sheet_view.showGridLines = False
        ws2.column_dimensions["A"].width = 5
        ws2.column_dimensions["B"].width = 38
        ws2.column_dimensions["C"].width = 50
        ws2.column_dimensions["D"].width = 16
        ws2.column_dimensions["E"].width = 50
        ws2.column_dimensions["F"].width = 16

        # Title
        ws2.merge_cells("A1:F1")
        _set(ws2["A1"], sc_a.name, bold=True, size=13, color="FFFFFF", bg=DARK, h="center")
        ws2.row_dimensions[1].height = 26

        # Agent sub-headers
        ws2.merge_cells("C2:D2")
        _set(ws2["C2"], AGENT_A_NAME, bold=True, color="FFFFFF", bg=GA, h="center")
        ws2.merge_cells("E2:F2")
        _set(ws2["E2"], AGENT_B_NAME, bold=True, color="FFFFFF", bg=GB, h="center")
        ws2.row_dimensions[2].height = 20

        # Column headers row
        for col, txt in enumerate(["#", "User Message", "Response", "Domain / ms", "Response", "Domain / ms"], 1):
            _set(ws2.cell(3, col), txt, bold=True, color="FFFFFF", bg=BLUE, h="center")
        ws2.row_dimensions[3].height = 18

        # Turn rows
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
                err  = bool(turn and turn.error)
                _set(ws2.cell(row, col), resp, size=10, bg=bg, wrap=True, v="top",
                     color=ERR if err else "000000")

            for col, turn in [(4, ta), (6, tb)]:
                meta = f"{turn.domain}\n{turn.latency_ms}ms" if turn else ""
                _set(ws2.cell(row, col), meta, size=9, italic=True, color="555555",
                     bg=bg, h="center", v="center", wrap=True)

            ws2.row_dimensions[row].height = 90

        # Totals row
        tr = max_turns + 4
        _set(ws2.cell(tr, 1), "Σ", bold=True, bg=LBLUE, h="center")
        _set(ws2.cell(tr, 2), "Total Latency", bold=True, bg=LGRAY)
        _set(ws2.cell(tr, 3), f"{sc_a.total_latency_ms}ms", bold=True, bg=LBLUE, h="center")
        _set(ws2.cell(tr, 5), f"{sc_b.total_latency_ms}ms", bold=True, bg=LBLUE, h="center")
        for col in (4, 6):
            _set(ws2.cell(tr, col), "", bg=LBLUE)
        ws2.row_dimensions[tr].height = 20

    wb.save(path)
    print(f"\n  {GRN}Report saved → {path}{R}")


# ── Main ───────────────────────────────────────────────────────────────────────

async def main() -> None:
    sep("AGENT COMPARISON TEST", "═")

    async with httpx.AsyncClient() as client:
        for url, name in [(AGENT_A_URL, AGENT_A_NAME), (AGENT_B_URL, AGENT_B_NAME)]:
            try:
                r = await client.get(url.replace("/agent", "/"), timeout=5)
                print(f"  {GRN}✓ {name} reachable ({r.status_code}){R}")
            except Exception:
                print(f"  {RED}✗ {name} not reachable at {url}{R}")
                return

        sep(f"Running: {AGENT_A_NAME}", "─")
        results_a = await run_agent(client, AGENT_A_URL, AGENT_A_NAME)

        sep(f"Running: {AGENT_B_NAME}", "─")
        results_b = await run_agent(client, AGENT_B_URL, AGENT_B_NAME)

    sep("Generating Report", "─")
    build_report(results_a, results_b, REPORT_PATH)
    sep("DONE", "═")


if __name__ == "__main__":
    asyncio.run(main())