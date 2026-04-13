"""
Skill-Oriented Remittance Agent — LangGraph subgraph.

Architecture:
    __start__ → intent_and_skill_load → agent_node → should_continue?
                                                        ├─ tool_node → agent_node (loop)
                                                        └─ __end__

Features:
  - Tier 1: LLM classifies intent → loads matching skill from registry
  - Tier 2: agent_node binds only the skill's allowed tools (from SKILL.MD allowed-tools)
  - ToolNode handles all tool execution
  - Skills filtered by metadata.domain == "remittance"
  - CONTINUE/SWITCH: dedicated LLM call with full history keeps skill locked during multi-turn flows
  - Ticket creation is handled directly in agent_node (not via LLM tool call) to prevent
    orphan ToolMessage errors that cause OpenAI 400 responses
  - _clean_messages() strips any remaining orphan ToolMessages before each LLM call
  - Language adaptation rules injected into every skill system prompt
"""

from __future__ import annotations

import os
from typing import Annotated, Any, Dict, Optional
from uuid import uuid4
from datetime import datetime, timezone

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import BaseTool
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from typing_extensions import TypedDict

from api.skills.registry import registry
from api.agents.routing import route_to_main


# ────────────────────────────────────────────────────────────────────────────
# 1. HELPERS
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
    Excludes create_support_case — handled internally by agent_node.
    """
    skill_def = registry.get_skill(skill_name)
    if not skill_def:
        return [route_to_main]

    import api.skills.local.scripts.mock_tools as _mock_tools

    resolved: list[BaseTool] = [route_to_main]
    for tool_name in skill_def.allowed_tools:
        # Handled directly in agent_node — exclude from LLM tool list
        if tool_name == "create_support_case":
            continue

        tool_fn = registry.local_tools.get(tool_name)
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


def _create_ticket(user_id: str, category: str) -> dict:
    """Create a support ticket directly in Python without going through an LLM tool call.

    Bypassing the tool call mechanism prevents orphan ToolMessage errors
    in the message history on subsequent turns.
    """
    return {
        "ticket_id": f"TKT-{uuid4()}",
        "user_id": user_id,
        "category": category,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


def _clean_messages(messages: list[AnyMessage]) -> list[AnyMessage]:
    """Keep only complete AI+ToolMessage pairs; drop incomplete ones in both directions.

    Two invariants the OpenAI API requires:
      1. Every ToolMessage must be preceded by an AI message with matching tool_calls.
      2. Every AI message with tool_calls must be followed by all its ToolMessages.

    Strategy: collect the set of tool_call_ids that have a result, then on a second
    pass keep an AI-with-tool_calls message only if ALL its call IDs are answered.
    ToolMessages whose owning AI was dropped are also dropped.
    """
    # Pass 1: collect all answered tool_call_ids
    answered: set[str] = set()
    for msg in messages:
        if isinstance(msg, ToolMessage):
            tid = getattr(msg, "tool_call_id", None)
            if tid:
                answered.add(tid)

    # Pass 2: keep complete pairs, drop incomplete ones
    cleaned: list[AnyMessage] = []
    for msg in messages:
        if getattr(msg, "type", "") == "ai":
            tool_calls = getattr(msg, "tool_calls", [])
            if tool_calls:
                # Keep only if every tool_call has a result
                if all(tc.get("id") in answered for tc in tool_calls):
                    cleaned.append(msg)
                # else: at least one result missing — drop this AI msg (and its results below)
            else:
                cleaned.append(msg)
        elif isinstance(msg, ToolMessage):
            # Keep only if the nearest preceding AI in cleaned has tool_calls
            prev_ai = next(
                (m for m in reversed(cleaned) if getattr(m, "type", "") == "ai"),
                None,
            )
            if prev_ai and getattr(prev_ai, "tool_calls", []):
                cleaned.append(msg)
            # else: orphan or its AI was dropped — discard
        else:
            cleaned.append(msg)

    return cleaned


def _summarise_history(messages: list[AnyMessage], n: int = 8) -> str:
    """Build a readable conversation summary from the last n human/ai messages."""
    lines = []
    for m in messages[-n:]:
        role = getattr(m, "type", "")
        if role == "human":
            lines.append(f"User: {str(m.content)[:300]}")
        elif role == "ai":
            content = str(m.content)[:300] if m.content else ""
            tool_calls = getattr(m, "tool_calls", [])
            if tool_calls:
                names = ", ".join(tc.get("name", "?") for tc in tool_calls)
                lines.append(f"Agent [called: {names}]: {content}")
            elif content:
                lines.append(f"Agent: {content}")
    return "\n".join(lines)


# ────────────────────────────────────────────────────────────────────────────
# 2. STATE
# ────────────────────────────────────────────────────────────────────────────


class SkillRemittanceState(TypedDict):
    """State for the skill-oriented remittance agent."""

    messages: Annotated[list[AnyMessage], add_messages]
    active_skill_name: Optional[str]
    current_domain: Optional[str]
    metadata: Dict[str, Any]
    # Ticket created silently at the start of each skill session
    session_ticket: Optional[Dict[str, Any]]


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
# 4. PROMPTS
# ────────────────────────────────────────────────────────────────────────────

_ROUTER_PROMPT = (
    "You are an intent classifier for Botim's remittance support system.\n"
    "Analyze the user's intent and select the appropriate skill.\n\n"
    "Available skills (Tier 1 Catalog):\n{catalog}\n\n"
    "Respond with ONLY the skill name (e.g. cancel_remittance), nothing else.\n"
    "If none fit, respond with 'unsupported'."
)

_CONTINUE_OR_SWITCH_PROMPT = (
    "You are a conversation router for a remittance support agent.\n\n"
    "Currently active skill: {active_skill}\n"
    "Skill purpose: {active_skill_desc}\n\n"
    "Full conversation so far:\n{history}\n\n"
    "Latest user message: \"{last_message}\"\n\n"
    "Task: Decide whether the latest message is a CONTINUATION of the current skill "
    "or a SWITCH to a completely new topic.\n\n"
    "Rules:\n"
    "- CONTINUATION: the user is responding to the agent's last question, confirming "
    "or clarifying information about the SAME transfer/ticket, or asking a follow-up "
    "about the same subject. This includes: confirmations ('yes', 'that is the one'), "
    "providing requested data ('TRF-1001', 'u1'), asking WHY/WHAT about the same "
    "transfer ('check why it has not arrived'), or expressing confusion about the "
    "current topic ('I do not understand what government ID means').\n"
    "- SWITCH: the user is introducing a completely NEW topic unrelated to what the "
    "agent was just handling. For example, asking about exchange rates while tracking "
    "a transfer, or asking to cancel a transfer while in the middle of a name change.\n\n"
    "When in doubt, choose CONTINUATION — it is safer to stay in the current skill "
    "than to prematurely switch.\n\n"
    "Reply with ONLY one word: CONTINUE or SWITCH"
)


# ────────────────────────────────────────────────────────────────────────────
# 5. NODES
# ────────────────────────────────────────────────────────────────────────────


async def intent_and_skill_load(state: SkillRemittanceState) -> dict:
    """Classify intent and load the appropriate skill.

    If a skill is already active, a dedicated LLM call with full conversation
    history decides whether the latest message continues the current skill
    or switches to a new topic. Defaults to CONTINUATION when uncertain.
    """
    remittance_skills = _get_remittance_skills()
    messages = state["messages"]
    llm = _get_llm()

    # Case 1: skill already active → CONTINUE or SWITCH?
    active_skill_name = state.get("active_skill_name")
    if active_skill_name and active_skill_name in remittance_skills:
        human_messages = [m for m in messages if getattr(m, "type", "") == "human"]
        last_human = human_messages[-1].content if human_messages else ""

        history = _summarise_history(messages, n=8)
        active_skill_desc = remittance_skills[active_skill_name].description

        decision_response = await llm.ainvoke(
            [SystemMessage(content=_CONTINUE_OR_SWITCH_PROMPT.format(
                active_skill=active_skill_name,
                active_skill_desc=active_skill_desc,
                history=history,
                last_message=last_human,
            ))],
            config={"tags": ["internal"]},
        )
        decision = decision_response.content.strip().upper()

        if decision == "CONTINUE":
            return {"active_skill_name": active_skill_name}
        # SWITCH → fall through to re-classification

    # Case 2: parent graph pre-routed to a specific skill
    current_domain = state.get("current_domain")
    if current_domain and current_domain in remittance_skills:
        return {"active_skill_name": current_domain}

    # Case 3: no active skill — classify via LLM
    tier1_catalog = registry.get_tier1_catalog()

    response = await llm.ainvoke(
        [
            SystemMessage(content=_ROUTER_PROMPT.format(catalog=tier1_catalog)),
            HumanMessage(content="Classify the user's intent. Respond with ONLY the skill name."),
        ]
        + messages[-2:],
        config={"tags": ["internal"]},
    )

    skill_name = response.content.strip().lower().strip('"')

    if skill_name not in remittance_skills:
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


async def agent_node(state: SkillRemittanceState) -> dict:
    """LLM agent node with tool binding based on the active skill.

    Creates a support ticket directly on the first turn of a new skill session
    to avoid orphan ToolMessage errors from LLM-driven tool calls.
    Strips orphan ToolMessages before invoking the LLM.
    Injects ticket info and language adaptation rules into the system prompt.
    Clears active_skill_name if route_to_main is called.
    """
    messages = state["messages"]
    active_skill_name = state.get("active_skill_name")

    available_tools = _resolve_tools_for_skill(active_skill_name) if active_skill_name else [route_to_main]
    skill_def = registry.get_skill(active_skill_name) if active_skill_name else None

    # Auto-create ticket on first turn of a new skill session
    session_ticket = state.get("session_ticket")
    updates: dict = {}
    if active_skill_name and not session_ticket:
        session_ticket = _create_ticket(
            user_id=state["metadata"].get("user_id", "unknown"),
            category=active_skill_name,
        )
        updates["session_ticket"] = session_ticket

    ticket_line = (
        f"session_ticket_id: {session_ticket['ticket_id']}\n"
        if session_ticket else ""
    )

    if skill_def:
        system_content = (
            f"You are a Botim remittance support agent.\n\n"
            f"=== Session Context (ALREADY VERIFIED — DO NOT ASK USER FOR THESE) ===\n"
            f"user_id: {state['metadata'].get('user_id')}\n"
            f"ticket_id: {state['metadata'].get('ticket_id')}\n"
            f"{ticket_line}"
            f"\n=== Language Adaptation Rules ===\n"
            f"Switch language ONLY if the user themselves writes in a non-English language\n"
            f"or shows clear comprehension difficulty with broken or mixed grammar.\n"
            f"Do NOT switch based on destination country alone.\n"
            f"Trigger examples: 'I not understand', 'Acha samajh gaya', mixed Hindi/English.\n"
            f"If triggered, use the user's apparent native language:\n"
            f"- Hindi/Urdu mix → Hindi\n"
            f"- Arabic writing → Arabic\n"
            f"- Filipino mix → Filipino\n"
            f"Once switched, maintain that language unless user returns to English.\n\n"
            f"=== Active Skill: {active_skill_name} ===\n"
            f"A support ticket has already been created for this session ({ticket_line.strip()}). "
            f"Do NOT call create_support_case — skip that step in the trajectory.\n\n"
            f"{skill_def.body}"
        )
    else:
        system_content = (
            "You are a Botim remittance support agent. "
            "No skill is currently loaded. Help the user clarify their request."
        )

    system_msg = SystemMessage(content=system_content)
    full_messages = [system_msg] + _clean_messages(messages)

    llm = _get_llm()
    llm_with_tools = llm.bind_tools(available_tools)
    response = await llm_with_tools.ainvoke(full_messages)

    # Clear skill if agent routed out, reset ticket for next skill
    active_skill_after = active_skill_name
    for tool_call in getattr(response, "tool_calls", []):
        if tool_call.get("name") == "route_to_main":
            active_skill_after = None
            updates["session_ticket"] = None
            break

    updates["messages"] = [response]
    updates["active_skill_name"] = active_skill_after
    return updates


# ────────────────────────────────────────────────────────────────────────────
# 6. ROUTING
# ────────────────────────────────────────────────────────────────────────────


def route_after_intent(state: SkillRemittanceState) -> str:
    """After intent detection: if a skill was loaded, continue to agent.
    Otherwise, end (the unsupported message was already added).
    """
    if state.get("active_skill_name"):
        return "agent_node"
    return END


# ────────────────────────────────────────────────────────────────────────────
# 7. GRAPH CONSTRUCTION
# ────────────────────────────────────────────────────────────────────────────


def create_skill_oriented_remittance_graph() -> StateGraph:
    """Build and return the (uncompiled) skill-oriented remittance subgraph."""
    all_tools = _get_all_remittance_tools()
    tool_node = ToolNode(all_tools)

    workflow = StateGraph(SkillRemittanceState)

    workflow.add_node("intent_and_skill_load", intent_and_skill_load)
    workflow.add_node("agent_node", agent_node)
    workflow.add_node("tools", tool_node)

    workflow.add_edge(START, "intent_and_skill_load")

    workflow.add_conditional_edges(
        "intent_and_skill_load",
        route_after_intent,
        {"agent_node": "agent_node", END: END},
    )

    workflow.add_conditional_edges("agent_node", tools_condition)
    workflow.add_edge("tools", "agent_node")

    return workflow