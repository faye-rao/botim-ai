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
from typing import Annotated, Any, Dict, Optional, List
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
from api.agents.routing import route_to_main, ROUTE_TO_MAIN


from api.skills.mcp_manager import build_remittance_tools as _build_mcp_tools
_MCP_TOOLS_MAP: dict[str, BaseTool] = {t.name: t for t in _build_mcp_tools()}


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

    from api.skills.mcp_manager import build_remittance_tools as _build_mcp_tools
    import api.skills.local.scripts.mock_tools_olds as _mock_tools

    _mcp_tools_map = {t.name: t for t in _build_mcp_tools()}

    resolved: list[BaseTool] = [route_to_main]
    for tool_name in skill_def.allowed_tools:
        if tool_name == "create_support_case":
            continue

        # Önce MCP, sonra registry, sonra mock fallback
        tool_fn = _mcp_tools_map.get(tool_name)
        if tool_fn is None:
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
    # Set to ROUTE_TO_MAIN sentinel when agent calls route_to_main
    error_message: Optional[str]
    tools_used: List[str]
    # Transfer data locked after the first successful get_transfer_status call.
    # Injected into system prompt so the LLM never re-fetches the same transfer.
    confirmed_transfer: Optional[Dict[str, Any]]
    # Active language of the conversation, defaults to English
    language: Optional[str]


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
    "Prior active skill: {prior_skill}\n\n"
    "CONTEXT RULE: If the prior skill is a remittance skill and the user says "
    "'change name', 'wrong name', or 'update recipient', classify as the "
    "recipient name change skill — not a generic account request.\n\n"
    "Respond with ONLY the skill name (e.g. cancel_remittance), nothing else.\n"
    "If none fit, respond with 'unsupported'."
)

_CONTINUE_OR_SWITCH_PROMPT = (
    "You are a conversation router for a multi-skill support agent.\n\n"
    "Currently active skill: {active_skill}\n"
    "Skill purpose: {active_skill_desc}\n\n"
    "Conversation so far:\n{history}\n\n"
    "Latest user message: \"{last_message}\"\n\n"
    "Decide: is the latest message a CONTINUATION of the active skill "
    "or a SWITCH to a different topic?\n\n"
    "CONTINUE when the user is:\n"
    "- Responding to the agent's last question (confirmations, corrections)\n"
    "- Providing data the agent requested\n"
    "- Asking a follow-up about the same task or entity\n\n"
    "SWITCH when the user is:\n"
    "- Requesting a different action or workflow\n"
    "- Asking a general knowledge / informational question "
    "('what is X', 'how does Y work', 'explain Z') — these need a "
    "different skill with access to the knowledge base\n"
    "- Changing the subject entirely\n\n"
    "ALWAYS CONTINUE if:\n"
    "- A handoff_to_human was already called in the conversation\n"
    "- A specific entity (e.g. a transaction or ticket) is already locked "
    "in the conversation and the user is still asking about it\n\n"
    "Reply with ONLY one word: CONTINUE or SWITCH"
)


# ────────────────────────────────────────────────────────────────────────────
# 5. NODES
# ────────────────────────────────────────────────────────────────────────────


async def intent_and_skill_load(state: SkillRemittanceState) -> dict:
    remittance_skills = _get_remittance_skills()
    messages = state["messages"]
    llm = _get_llm()

    active_skill_name = state.get("active_skill_name")
    print(f"[DEBUG intent_load] active_skill_name={active_skill_name}, current_domain={state.get('current_domain')}")

    if active_skill_name and active_skill_name in remittance_skills:
        # ── Active skill exists: ask LLM whether to CONTINUE or SWITCH ──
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
        print(f"[DEBUG intent_load] CONTINUE/SWITCH decision={decision}")

        if decision == "CONTINUE":
            return {
                "active_skill_name": active_skill_name,
                "current_domain": active_skill_name,
            }

        return {
            "active_skill_name": None,
            "error_message": ROUTE_TO_MAIN,
        }

    else:
        # ── No active skill: accept parent graph's pre-routed domain ──
        current_domain = state.get("current_domain")
        if current_domain and current_domain in remittance_skills:
            return {
                "active_skill_name": current_domain,
                "current_domain": current_domain,
            }

    # ── Classify from scratch via LLM ──
    tier1_catalog = registry.get_tier1_catalog()

    response = await llm.ainvoke(
        [
            SystemMessage(content=_ROUTER_PROMPT.format(
                catalog=tier1_catalog,
                prior_skill=active_skill_name or "none",
            )),
            HumanMessage(content="Classify the user's intent. Respond with ONLY the skill name."),
        ]
        + messages[-2:],
        config={"tags": ["internal"]},
    )

    skill_name = response.content.strip().lower().strip('"')
    print(f"[DEBUG intent_load] re-classified → {skill_name}")

    if skill_name not in remittance_skills:
        return {
            "active_skill_name": None,
            "error_message": ROUTE_TO_MAIN,
        }

    return {
        "active_skill_name": skill_name,
        "current_domain": skill_name,
    }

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

    # Idempotency guard: if handoff_to_human was already called this session,
    # remove it from available tools so the LLM cannot call it again.
    already_handed_off = "handoff_to_human" in (state.get("tools_used") or [])
    if already_handed_off:
        available_tools = [t for t in available_tools if t.name != "handoff_to_human"]
        print(f"[DEBUG agent_node] handoff_to_human already called — removed from tool list")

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

    # ── Fix 1: Auto-extract confirmed_transfer from ToolMessages ──────────
    # Once get_transfer_status has been called and returned successfully,
    # lock the result into state so the LLM never needs to re-fetch it.
    confirmed_transfer = state.get("confirmed_transfer")
    if not confirmed_transfer:
        import json as _json
        for msg in reversed(messages):
            if isinstance(msg, ToolMessage) and getattr(msg, "name", "") == "get_transfer_status":
                try:
                    result = _json.loads(msg.content) if isinstance(msg.content, str) else msg.content
                    if isinstance(result, dict) and not result.get("error"):
                        confirmed_transfer = result
                        updates["confirmed_transfer"] = confirmed_transfer
                        print(f"[DEBUG agent_node] confirmed_transfer locked: {confirmed_transfer.get('transfer_id')}")
                except Exception:
                    pass
                break

    # Build the transfer context block injected into every system prompt.
    if confirmed_transfer:
        transfer_context = (
            f"\n=== Confirmed Transfer (ALREADY FETCHED — do NOT call get_transfer_status again) ===\n"
            f"transfer_id   : {confirmed_transfer.get('transfer_id', 'N/A')}\n"
            f"status        : {confirmed_transfer.get('status', 'N/A')}\n"
            f"channel       : {confirmed_transfer.get('channel', 'N/A')}\n"
            f"recipient     : {confirmed_transfer.get('recipient_name', 'N/A')}\n"
            f"amount        : {confirmed_transfer.get('amount', 'N/A')} {confirmed_transfer.get('currency', '')}\n"
            f"destination   : {confirmed_transfer.get('destination_country', 'N/A')}\n"
            f"created_at    : {confirmed_transfer.get('created_at', 'N/A')}\n"
        )
    else:
        transfer_context = ""

    if skill_def:
        system_content = (
            f"You are a Botim remittance support agent.\n\n"
            f"=== Session Context (ALREADY VERIFIED — DO NOT ASK USER FOR THESE) ===\n"
            f"user_id: {state['metadata'].get('user_id')}\n"
            f"ticket_id: {state['metadata'].get('ticket_id')}\n"
            f"{ticket_line}"
            f"{transfer_context}"
            f"\n=== Conversation Behaviour Rules ===\n"
            f"If the user's message signals that they have understood and intend to act\n"
            f"on their own (acknowledgement, agreement, or intent to proceed independently),\n"
            f"do NOT call any tool. Respond with a brief, warm closing message and wait.\n\n"
            f"\n=== Language Adaptation Rules ===\n"
            f"Current conversation language: {state.get('language') or 'English'}\n"
            f"You MUST respond in the current conversation language.\n"
            f"IMPORTANT EXCEPTION: If the user writes in a non-English language, mixes multiple languages (e.g., Hinglish), or uses broken grammar indicating they might struggle with formal English, you MUST autonomously switch to their native conversational language (e.g., Hindi, Arabic, Tagalog) to ensure clarity.\n"
            f"CRITICAL INSTRUCTION: If you are switching languages, you MUST start your response EXACTLY with the tag `[LANG: <LanguageName>]` (e.g., `[LANG: Hindi]`). Put nothing before the tag. Write the rest of your response in the new language.\n"
            f"=== Active Skill: {active_skill_name} ===\n"
            f"A support ticket has already been created for this session ({ticket_line.strip()}).\n\n"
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

    import re
    if isinstance(response.content, str) and response.content:
        lang_match = re.search(r"\[LANG:\s*(?P<lang>[^\]]+)\]", response.content, re.IGNORECASE)
        if lang_match:
            new_language = lang_match.group("lang").strip()
            updates["language"] = new_language
            print(f"[DEBUG agent_node] Language switched to: {new_language}")
            # Strip the tag so the user doesn't see it
            response.content = response.content.replace(lang_match.group(0), "").strip()

    # Clear skill if agent routed out, reset ticket for next skill
    active_skill_after = active_skill_name
    messages_to_add = [response]

    route_called = False
    for tool_call in getattr(response, "tool_calls", []):
        if tool_call.get("name") == "route_to_main":
            route_called = True
            break

    if route_called:
        active_skill_after = None
        updates["session_ticket"] = None
        updates["confirmed_transfer"] = None  # Reset on skill switch
        updates["error_message"] = ROUTE_TO_MAIN
        print(f"[DEBUG agent_node] route_to_main detected — setting sentinel")
        # OpenAI requires every tool call in an AIMessage to be followed by a ToolMessage.
        # Since we are aborting the subgraph and not executing the tools via ToolNode,
        # we append synthetic ToolMessages here.
        for tc in getattr(response, "tool_calls", []):
            messages_to_add.append(
                ToolMessage(
                    content="Router notification accepted.",
                    tool_call_id=tc["id"],
                    name=tc["name"],
                )
            )


    tools_called = [
        tc["name"] for tc in getattr(response, "tool_calls", [])
        if tc["name"] != "route_to_main"
    ]
    if tools_called:
        existing = state.get("tools_used") or []
        updates["tools_used"] = existing + tools_called

    updates["messages"] = messages_to_add
    updates["active_skill_name"] = active_skill_after
    print(f"[DEBUG agent_node] returning: active_skill={active_skill_after}, error_message={updates.get('error_message')}")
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


def _should_continue(state: SkillRemittanceState) -> str:
    """After agent_node: if route_to_main was called, end immediately
    (the sentinel is already set). Otherwise, delegate to tools_condition.
    """
    err = state.get("error_message")
    result = tools_condition(state)
    print(f"[DEBUG _should_continue] error_message={err!r}, tools_condition={result!r}")
    if err == ROUTE_TO_MAIN:
        print(f"[DEBUG _should_continue] → END (sentinel detected)")
        return END
    print(f"[DEBUG _should_continue] → {result}")
    return result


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

    workflow.add_conditional_edges(
        "agent_node",
        _should_continue,
        {"tools": "tools", END: END},
    )
    workflow.add_edge("tools", "agent_node")

    return workflow