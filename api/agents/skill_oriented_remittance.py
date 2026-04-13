"""
Skill-Oriented Remittance Agent — LangGraph subgraph.

Ports the skill-loading + dynamic tool binding pattern from test2.py
into the botim-ai project structure.

Architecture:
    __start__ → intent_and_skill_load → agent_node → should_continue?
                                                        ├─ tool_node → agent_node (loop)
                                                        └─ __end__

Features:
  - Tier 1: LLM classifies intent → loads matching skill from registry
  - Tier 2: agent_node binds only the skill's allowed tools (from SKILL.MD allowed-tools)
  - ToolNode handles all tool execution
  - Skills filtered by metadata.domain == "remittance"
"""

from __future__ import annotations

import os
from typing import Annotated, Any, Dict, Optional

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage
from langchain_core.tools import BaseTool
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from typing_extensions import TypedDict

from api.skills.registry import registry
from api.agents.routing import route_to_main


# ────────────────────────────────────────────────────────────────────────────
# 1. HELPERS — Resolve remittance skills & tools from registry
# ────────────────────────────────────────────────────────────────────────────


def _get_remittance_skills() -> dict:
    """Return all skills from the registry where metadata.domain == 'remittance'.

    Excludes subgraph-type skills (they have their own graph).
    """
    return {
        name: skill_def
        for name, skill_def in registry.catalog.items()
        if skill_def.metadata.get("domain") == "remittance"
        and skill_def.skill_type != "subgraph"
    }


def _resolve_tools_for_skill(skill_name: str) -> list[BaseTool]:
    """Resolve the allowed tools for a skill from registry.local_tools.

    Reads the skill's allowed_tools list and resolves each tool name
    from the registry's local_tools map. Falls back to the shared
    remittance mock_tools module. Always includes route_to_main.
    """
    skill_def = registry.get_skill(skill_name)
    if not skill_def:
        return [route_to_main]

    # Lazy import of shared remittance tools as fallback
    import api.skills.local.scripts.mock_tools as _mock_tools

    resolved: list[BaseTool] = [route_to_main]
    for tool_name in skill_def.allowed_tools:
        tool_fn = registry.local_tools.get(tool_name)

        # Fallback: check shared remittance mock_tools module
        if tool_fn is None:
            tool_fn = getattr(_mock_tools, tool_name, None)

        if tool_fn is not None:
            if isinstance(tool_fn, BaseTool):
                resolved.append(tool_fn)
            else:
                from langchain_core.tools import tool as lc_tool
                resolved.append(lc_tool(tool_fn))
        else:
            print(f"Warning: Could not resolve tool '{tool_name}' for skill '{skill_name}'")

    return resolved


def _get_all_remittance_tools() -> list[BaseTool]:
    """Collect ALL tools across all remittance-domain skills for the ToolNode.

    ToolNode needs to know about every possible tool that could be called.
    """
    seen: dict[str, BaseTool] = {"route_to_main": route_to_main}
    for skill_name in _get_remittance_skills():
        for tool in _resolve_tools_for_skill(skill_name):
            if tool.name not in seen:
                seen[tool.name] = tool
    return list(seen.values())


# ────────────────────────────────────────────────────────────────────────────
# 2. STATE
# ────────────────────────────────────────────────────────────────────────────


class SkillRemittanceState(TypedDict):
    """Minimal state for the skill-oriented remittance agent."""

    messages: Annotated[list[AnyMessage], add_messages]
    # Name of the currently loaded skill (None before intent detection)
    active_skill_name: Optional[str]
    # The domain assigned by the main router
    current_domain: Optional[str]
    # Immutable session info passed from the parent graph
    metadata: Dict[str, Any]


# ────────────────────────────────────────────────────────────────────────────
# 3. LLM HELPER
# ────────────────────────────────────────────────────────────────────────────


def _get_llm() -> ChatOpenAI:
    return ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


# ────────────────────────────────────────────────────────────────────────────
# 4. NODES
# ────────────────────────────────────────────────────────────────────────────


# ── Node 1: Intent Classification + Skill Loading ────────────────────────────

_ROUTER_PROMPT = (
    "You are an intent classifier for Botim's remittance support system.\n"
    "Analyze the user's intent and select the appropriate skill.\n\n"
    "Available skills (Tier 1 Catalog):\n{catalog}\n\n"
    "Respond with ONLY the skill name (e.g. cancel_remittance), nothing else.\n"
    "If none fit, respond with 'unsupported'."
)


async def intent_and_skill_load(state: SkillRemittanceState) -> dict:
    """Classify the user's intent using the Tier 1 catalog and load the skill.

    Uses registry.get_tier1_catalog() — same pattern as the main router.
    Only skills with metadata.domain == 'remittance' are accepted.
    """
    tier1_catalog = registry.get_tier1_catalog()
    system = _ROUTER_PROMPT.format(catalog=tier1_catalog)

    messages = state["messages"]

    remittance_skills = _get_remittance_skills()
    
    # If the parent graph already routed us to a specific remittance sub-skill, use it
    current_domain = state.get("current_domain")
    if current_domain and current_domain in remittance_skills:
        return {"active_skill_name": current_domain}

    llm = _get_llm()
    response = await llm.ainvoke(
        [
            SystemMessage(content=system),
            HumanMessage(content="Classify the user's intent. Respond with ONLY the skill name."),
        ]
        + messages[-2:],
        config={"tags": ["internal"]},
    )

    skill_name = response.content.strip().lower().strip('"')

    if skill_name not in remittance_skills:
        # Build a user-friendly list from the registry
        skill_list = "\n".join(
            f"• {sd.description}" for sd in remittance_skills.values()
        )
        msg = AIMessage(
            content=(
                f"I can help you with:\n{skill_list}\n\n"
                "Could you please clarify what you'd like to do?"
            )
        )
        return {"messages": [msg], "active_skill_name": None}

    return {"active_skill_name": skill_name}


# ── Node 2: Agent (LLM with dynamic tool binding) ────────────────────────────


async def agent_node(state: SkillRemittanceState) -> dict:
    """LLM agent node with tool binding based on the active skill.

    Reads the active skill from the registry, restricts available tools
    to only those listed in the skill's allowed-tools, binds them
    to the LLM, and invokes.
    """
    messages = state["messages"]
    active_skill_name = state.get("active_skill_name")

    # Resolve tools from the skill's allowed-tools via registry
    available_tools = _resolve_tools_for_skill(active_skill_name) if active_skill_name else [route_to_main]

    # Build system message from the skill's body
    skill_def = registry.get_skill(active_skill_name) if active_skill_name else None
    
    context_str = "\n".join([f"{k}: {v}" for k, v in state.get("metadata", {}).items()])
    
    if skill_def:
        system_content = (
        f"You are a Botim remittance support agent.\n\n"
        f"=== Session Context (ALREADY VERIFIED — DO NOT ASK USER FOR THESE) ===\n"
        f"user_id: {state['metadata'].get('user_id')}\n"
        f"ticket_id: {state['metadata'].get('ticket_id')}\n\n"
        f"=== Active Skill: {active_skill_name} ===\n\n"
        f"{skill_def.body}"
        )
    else:
        system_content = (
            "You are a Botim remittance support agent. "
            "No skill is currently loaded. Help the user clarify their request."
        )

    system_msg = SystemMessage(content=system_content)
    full_messages = [system_msg] + messages

    llm = _get_llm()
    llm_with_tools = llm.bind_tools(available_tools)
    response = await llm_with_tools.ainvoke(full_messages)

    return {"messages": [response]}


# ────────────────────────────────────────────────────────────────────────────
# 5. ROUTING
# ────────────────────────────────────────────────────────────────────────────


def route_after_intent(state: SkillRemittanceState) -> str:
    """After intent detection: if a skill was loaded, continue to agent.
    Otherwise, end (the unsupported message was already added).
    """
    if state.get("active_skill_name"):
        return "agent_node"
    return END


# ────────────────────────────────────────────────────────────────────────────
# 6. GRAPH CONSTRUCTION
# ────────────────────────────────────────────────────────────────────────────


def create_skill_oriented_remittance_graph() -> StateGraph:
    """Build and return the (uncompiled) skill-oriented remittance subgraph.

    Flow:
        __start__ → intent_and_skill_load → agent_node ⇄ tool_node
                                          └─ __end__
    """

    # ToolNode needs all possible tools across all remittance skills
    all_tools = _get_all_remittance_tools()
    tool_node = ToolNode(all_tools)

    workflow = StateGraph(SkillRemittanceState)

    # -- Nodes --
    workflow.add_node("intent_and_skill_load", intent_and_skill_load)
    workflow.add_node("agent_node", agent_node)
    workflow.add_node("tools", tool_node)

    # -- Edges --
    workflow.add_edge(START, "intent_and_skill_load")

    # After intent: go to agent if skill loaded, else END
    workflow.add_conditional_edges(
        "intent_and_skill_load",
        route_after_intent,
        {"agent_node": "agent_node", END: END},
    )

    # Agent → tools_condition (built-in: checks for tool_calls)
    workflow.add_conditional_edges("agent_node", tools_condition)

    # Tools → back to agent
    workflow.add_edge("tools", "agent_node")

    return workflow
