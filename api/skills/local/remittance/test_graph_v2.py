#!/usr/bin/env python3
"""
Interactive test runner for the remittance LangGraph subgraph.

Run from the project root:
    conda run -n botim python api/skills/local/remittance/test_graph.py

Or activate the env first:
    conda activate botim
    python api/skills/local/remittance/test_graph.py
"""

import asyncio
import os
import sys
from pathlib import Path
from langfuse.langchain import CallbackHandler
from uuid import uuid4

# ── Path & env setup ──────────────────────────────────────────────────────────
# Project root is 4 levels up from this file.
PROJECT_ROOT = Path(__file__).resolve().parents[4]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

# Load api/.env (contains BASE_MODEL_NAME, CORE42_*, OPENAI_API_KEY, …)
ENV_FILE = PROJECT_ROOT / "api" / ".env"
if ENV_FILE.exists():
    from dotenv import load_dotenv
    load_dotenv(ENV_FILE)

# ── Imports (after path is set) ───────────────────────────────────────────────
from langchain_core.messages import AIMessage, HumanMessage, AIMessageChunk
from langgraph.checkpoint.memory import MemorySaver
from langgraph.types import Command

<<<<<<< Updated upstream
from api.skills.local.remittance.graph import create_remittance_graph
=======
from .sub_graph import create_remittance_graph
>>>>>>> Stashed changes

# ── Config ────────────────────────────────────────────────────────────────────
THREAD_ID = str(uuid4())
RUN_CONFIG = {
    "configurable": {"thread_id": THREAD_ID},
    "callbacks": [CallbackHandler()],
    "metadata": {
        "langfuse_user_id": "RemittanceTestUser",
        "langfuse_session_id": "RemittanceTestSession",
        "langfuse_tags": ["remittance", "devtest"],
    }
}

INITIAL_STATE = {
    # Fields shared with the parent AgentState
    "messages": [],
    "current_domain": "remittance",
    "active_skill": None,
    "tools_used": [],
    "guardrail_result": None,
    "metadata": {"user_id": "USR-TEST-001"},
    "user_profile": None,
}



# ── Streaming helper ──────────────────────────────────────────────────────────

async def run_until_pause(graph, payload, config):
    """
    Stream *graph* with *payload* until it either interrupts or ends.

    Returns:
        interrupt_value  – dict from interrupt() if the graph paused, else None
        terminal_message – content of the last AIMessage emitted before END, or None
    """
    interrupt_value = None
    terminal_parts = []
    streaming_started = False

<<<<<<< Updated upstream
    async for chunk in graph.astream(payload, config=config, stream_mode=["updates", "messages", "custom", "tasks"], subgraphs=True, version="v2"):
=======
    async for chunk in graph.astream(payload, config=config, stream_mode=["updates", "messages", "custom", "tasks", "checkpoints"], subgraphs=True, version="v2"):
>>>>>>> Stashed changes
        if chunk["type"] == "messages":
            msg, metadata = chunk["data"]
            if isinstance(msg, AIMessageChunk) and msg.content and "chat" in metadata.get("tags", []):
                if not streaming_started:
                    print("\nAgent: ", end="", flush=True)
                    streaming_started = True
                print(msg.content, end="", flush=True)
                terminal_parts.append(msg.content)
        elif chunk["type"] == "updates":
<<<<<<< Updated upstream
=======
            # print("UPDATES DATA:")
            # print(chunk["data"])
>>>>>>> Stashed changes
            if "__interrupt__" in chunk["data"]:
                interrupt_value = chunk["data"]["__interrupt__"][0].value
        elif chunk["type"] == "custom" and chunk["data"].get("type", "")=="template_message":
            print("\nAgent: ", end="", flush=True)
            print(chunk["data"]["content"])
<<<<<<< Updated upstream
        elif chunk["type"] == "tasks":
            print("TASK DATA:")
            print(chunk["data"])

=======

        elif chunk["type"] == "custom" and chunk["data"].get("type", "")=="node_output":
            print(chunk)
            
        elif chunk["type"] == "tasks":
            # print("TASK DATA:")
            # print(chunk["data"])
            pass
        elif chunk["type"] == "checkpoints":
            # print("CHECKPOINT DATA:")
            # print(chunk["data"])
            pass
>>>>>>> Stashed changes

    if streaming_started:
        print("\n")  # newline after streamed output

    terminal_message = "".join(terminal_parts) if terminal_parts else None
    return interrupt_value, terminal_message


# ── Main loop ─────────────────────────────────────────────────────────────────

async def main():
    graph = create_remittance_graph().compile(checkpointer=MemorySaver())

    print("\n" + "=" * 60)
    print("  Remittance Agent — Interactive Test")
    print(f"  Thread : {THREAD_ID}")
    print("  Type 'quit' or 'exit' to stop.")
    print("=" * 60 + "\n")

    # ── First turn ────────────────────────────────────────────────────────────
    user_input = input("You: ").strip()
    if user_input.lower() in ("quit", "exit", ""):
        return

    state = {**INITIAL_STATE, "messages": [HumanMessage(content=user_input)]}
    interrupt_val, terminal_msg = await run_until_pause(graph, state, RUN_CONFIG)

    # ── Conversation loop ─────────────────────────────────────────────────────
    while True:
        if interrupt_val is not None:
            # Graph paused — show message, ask for next input
            label = interrupt_val.get("type", "")
            prefix = f"Agent [{label}]" if label else "Agent"
            # print(f"\n{prefix}: {interrupt_val.get('message', '')}\n")

            user_input = input("You: ").strip()
            if user_input.lower() in ("quit", "exit", ""):
                print("\n[Session terminated by user]")
                break

            # Resume: pass new user message via Command.update so add_messages merges it
            resume_cmd = Command(
                resume={"messages": [HumanMessage(content=user_input)]},
            )
            interrupt_val, terminal_msg = await run_until_pause(
                graph, resume_cmd, RUN_CONFIG
            )

        elif terminal_msg is not None:
            # Already streamed live — just end the loop
            break

        else:
            # Graph ended silently (route_to_main or empty terminate)
            state_snapshot = graph.get_state(RUN_CONFIG)
            error = (state_snapshot.values or {}).get("error_message")
            if error == "__ROUTE_TO_MAIN__":
                print("\n[Agent: Request is outside remittance scope — routing to main graph]\n")
            else:
                print("\n[Conversation ended]\n")
            break

    print("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
