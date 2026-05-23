from __future__ import annotations

# test_state_flow.py
import asyncio

from langchain_core.messages import HumanMessage
from langgraph.checkpoint.memory import MemorySaver

from api.agents.graph import create_graph
from api.skills.registry import registry

# python -m api.tests.agent.state_test


async def main():
    registry.scan_skills()

    graph = create_graph().compile(checkpointer=MemorySaver())
    config = {"configurable": {"thread_id": "test-ticket-1"}}

    # Tur 1 â€” subgraph'a gir, ticket oluÅŸsun
    print("\n===== TUR 1 =====")
    state1 = await graph.ainvoke(
        {
            "messages": [HumanMessage(content="I want to cancel my transfer")],
            "metadata": {"user_id": "test-123"},
            "current_domain": None,
            "error_message": None,
            "session_ticket": None,
            "active_skill": None,
            "active_skill_name": None,
            "tools_used": [],
        },
        config=config,
    )
    print(f"active_skill_name : {state1.get('active_skill_name')}")
    print(f"session_ticket    : {state1.get('session_ticket')}")

    # Tur 2 â€” aynÄ± skill, ticket korunuyor mu?
    print("\n===== TUR 2 =====")
    state2 = await graph.ainvoke(
        {"messages": [HumanMessage(content="my transfer id is TXN123")]},
        config=config,
    )
    print(f"active_skill_name : {state2.get('active_skill_name')}")
    print(f"session_ticket    : {state2.get('session_ticket')}")

    print(f"tools_used        : {state1.get('tools_used')}")
    print(f"tools_used        : {state2.get('tools_used')}")


asyncio.run(main())
