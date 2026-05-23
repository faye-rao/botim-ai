from __future__ import annotations

from langchain_core.messages import SystemMessage
from langchain_openai import ChatOpenAI

from ..state import AgentState


async def skill_execution_node(state: AgentState) -> dict:
    """Executes the active Tier 2 skill instructions using the LLM with tool binding."""
    active_skill = state.get("active_skill")
    messages = state.get("messages", [])

    if not active_skill:
        # Fallback if no skill was resolved
        return {"messages": []}

    # Inject Tier 2 instruction body as the System Message
    sys_msg = SystemMessage(content=active_skill["body"])

    # Normally we would bind allowed tools here if they existed:
    # allowed_tools = active_skill.get("allowed_tools", [])
    # tools_dict = get_mcp_tools(allowed_tools) # mapping of name -> function
    # llm = ChatOpenAI(model="gpt-4o-mini", temperature=0).bind_tools(list(tools_dict.values()))

    llm = ChatOpenAI(model="gpt-4o-mini", temperature=0)
    response = await llm.ainvoke([sys_msg, *messages])

    return {"messages": [response], "tools_used": []}
