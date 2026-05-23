"""
Quick test for the skill-oriented remittance agent via the main graph.
Tests 3 scenarios: cancel, search, change name — with interrupt support.
"""

from __future__ import annotations
import asyncio
import os
import uuid

from dotenv import load_dotenv

load_dotenv()

# Fallback env vars from trial.py defaults
if not os.getenv("BASE_MODEL_NAME"):
    os.environ["BASE_MODEL_NAME"] = "gpt-4o-mini"
if not os.getenv("CORE42_BASE_URL"):
    os.environ["CORE42_BASE_URL"] = "https://api.core42.ai/v1/"
if not os.getenv("CORE42_API_KEY"):
    os.environ["CORE42_API_KEY"] = "3ac847a0dddb4c1f835b42696f255534"

from api.skills.registry import registry  # noqa: E402

registry.scan_skills()

from langchain_core.messages import HumanMessage  # noqa: E402
from langgraph.checkpoint.memory import InMemorySaver  # noqa: E402
from langgraph.types import Command  # noqa: E402

from api.agents.graph import create_graph  # noqa: E402

# ── Helpers ──────────────────────────────────────────────────────────────────

R = "\033[0m"
B = "\033[1m"
D = "\033[2m"
RED = "\033[91m"
GRN = "\033[92m"
YLW = "\033[93m"
BLU = "\033[94m"
MAG = "\033[95m"
CYN = "\033[96m"


def sep(text, ch="━", w=64):
    print(f"\n{CYN}{ch * w}{R}\n  {B}{text}{R}\n{CYN}{ch * w}{R}")


def show_messages(messages, n=6):
    for msg in messages[-n:]:
        role = getattr(msg, "type", "?")
        content = getattr(msg, "content", "")

        if role == "human":
            print(f"\n  {GRN}You:{R} {content}")
        elif role == "ai":
            for tc in getattr(msg, "tool_calls", []):
                print(f"\n  {BLU}Agent -> {tc['name']}({tc['args']}){R}")
            if content:
                print(f"\n  {MAG}Agent:{R}")
                for line in str(content).split("\n"):
                    print(f"    {line}")
        elif role == "tool":
            name = getattr(msg, "name", "?")
            short = str(content)[:200]
            dots = "..." if len(str(content)) > 200 else ""
            print(f"\n  {D}[tool:{name}] {short}{dots}{R}")


def check_interrupt(graph, config):
    """Check for interrupt. Returns interrupt value or None."""
    state = graph.get_state(config)
    if not state.next:
        return None

    for task in getattr(state, "tasks", []):
        if hasattr(task, "interrupts") and task.interrupts:
            for intr in task.interrupts:
                val = intr.value if hasattr(intr, "value") else intr
                print(f"\n  {YLW}{'━' * 52}{R}")
                print(f"  {YLW}INTERRUPT DETECTED{R}")
                if isinstance(val, dict):
                    print(
                        f"  {YLW}  {val.get('message', val.get('question', str(val))[:100])}{R}"
                    )
                else:
                    print(f"  {YLW}  {val}{R}")
                print(f"  {YLW}{'━' * 52}{R}")
                return val

    print(f"\n  {YLW}Graph paused at: {state.next}{R}")
    return "paused"


# ── Test scenarios ───────────────────────────────────────────────────────────


async def astream_invoke(graph, payload, config):
    """Run graph via astream and return the final state."""
    async for _chunk in graph.astream(
        payload,
        config=config,
        stream_mode=["updates", "messages", "custom"],
        subgraphs=True,
    ):
        # Just consume the stream
        pass

    # Get final state
    state = await graph.aget_state(config)
    return state.values


async def run_tests():
    print(f"\n  {D}Building main graph...{R}")
    print(
        f"  {D}Model: {os.getenv('BASE_MODEL_NAME')} @ {os.getenv('CORE42_BASE_URL')}{R}"
    )

    workflow = create_graph()
    checkpointer = InMemorySaver()
    graph = workflow.compile(checkpointer=checkpointer)

    print(f"  {GRN}Graph ready.{R}")

    # ── Scenario 1: Cancel a remittance transfer ─────────────────────────────
    sep("SCENARIO 1 — Cancel Transfer", "═")

    thread_1 = str(uuid.uuid4())
    config_1 = {"configurable": {"thread_id": thread_1}}
    input_1 = {
        "messages": [HumanMessage(content="I want to cancel my remittance transfer")],
        "metadata": {"user_id": "u1", "ticket_id": "test-1", "channel": "test"},
    }

    print(f"\n  {GRN}You:{R} I want to cancel my remittance transfer")
    try:
        result = await astream_invoke(graph, input_1, config_1)
        show_messages(result.get("messages", []), n=6)
        print(f"\n  {D}Domain: {result.get('current_domain', '?')}{R}")

        # Check for interrupt
        intr = check_interrupt(graph, config_1)
        if intr:
            sep("SCENARIO 1 — Resuming with user reply")
            print(f"\n  {GRN}You:{R} Yes, that's my transfer TRF-1001")
            resume_result = await astream_invoke(
                graph,
                Command(
                    resume={
                        "messages": [
                            HumanMessage(content="Yes, that's my transfer TRF-1001")
                        ]
                    }
                ),
                config_1,
            )
            show_messages(resume_result.get("messages", []), n=4)

        print(f"\n  {GRN}✅ Scenario 1 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 1 failed: {e}{R}")
        import traceback

        traceback.print_exc()

    # ── Scenario 2: Search for transactions ──────────────────────────────────
    sep("SCENARIO 2 — Search Remittance Order", "═")

    thread_2 = str(uuid.uuid4())
    config_2 = {"configurable": {"thread_id": thread_2}}
    input_2 = {
        "messages": [
            HumanMessage(content="Can you find my recent remittance transactions?")
        ],
        "metadata": {"user_id": "u1", "ticket_id": "test-2", "channel": "test"},
    }

    print(f"\n  {GRN}You:{R} Can you find my recent remittance transactions?")
    try:
        result = await astream_invoke(graph, input_2, config_2)
        show_messages(result.get("messages", []), n=6)
        print(f"\n  {D}Domain: {result.get('current_domain', '?')}{R}")
        print(f"\n  {GRN}✅ Scenario 2 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 2 failed: {e}{R}")
        import traceback

        traceback.print_exc()

    # ── Scenario 3: Change beneficiary name ──────────────────────────────────
    sep("SCENARIO 3 — Change Beneficiary Name", "═")

    thread_3 = str(uuid.uuid4())
    config_3 = {"configurable": {"thread_id": thread_3}}
    input_3 = {
        "messages": [
            HumanMessage(content="I need to change the recipient name on my transfer")
        ],
        "metadata": {"user_id": "u1", "ticket_id": "test-3", "channel": "test"},
    }

    print(f"\n  {GRN}You:{R} I need to change the recipient name on my transfer")
    try:
        result = await astream_invoke(graph, input_3, config_3)
        show_messages(result.get("messages", []), n=6)
        print(f"\n  {D}Domain: {result.get('current_domain', '?')}{R}")
        print(f"\n  {GRN}✅ Scenario 3 complete{R}")
    except Exception as e:
        print(f"\n  {RED}❌ Scenario 3 failed: {e}{R}")
        import traceback

        traceback.print_exc()

    sep("ALL TESTS DONE", "═")


if __name__ == "__main__":
    asyncio.run(run_tests())
