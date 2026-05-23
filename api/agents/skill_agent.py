"""
Universal Skill Agent — single LangGraph subgraph for ALL skills.

Graph shape:
    __start__ → intent_router → agent_node ⟷ tool_node → __end__
                     ↑_____________________↑  (internal handoff via ROUTE_TO_MAIN)

Replaces skill_oriented_remittance.py (domain-specific subgraph) and the
old skill_agent function in utils.py (manual tool-call loop).

Key design points:
- Tools are resolved from api.core.mcp_loader at construction time.
  Call build_skill_graph() after init() and after each reload_mcp().
- Every skill in the registry is reachable — no domain filter.
- CONTINUE / SWITCH decision keeps skills locked during multi-turn flows.
- confirmed_transfer is locked after the first get_transaction result to
  avoid redundant fetches on subsequent turns.
- Language is auto-detected from the user's messages.
"""

from __future__ import annotations

from datetime import datetime, timezone
from functools import cache
import json
import os
import re
from uuid import uuid4

from langchain_core.messages import (
    AnyMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.tools import BaseTool
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from api.agents.routing import ROUTE_TO_MAIN, route_to_main
from api.agents.state import AgentState, get_channel_guidelines
from api.skills.registry import registry

# ── LLM ──────────────────────────────────────────────────────────────────────


@cache
def _classifier_llm() -> ChatOpenAI:
    # CONTINUE/SWITCH and fresh-skill classification reply with one word.
    # Use CLASSIFIER_MODEL_NAME if set (small non-reasoning model recommended);
    # otherwise fall back to BASE_MODEL_NAME.
    model = os.getenv("CLASSIFIER_MODEL_NAME") or os.getenv("BASE_MODEL_NAME")
    if not model:
        raise RuntimeError("Neither CLASSIFIER_MODEL_NAME nor BASE_MODEL_NAME is set")
    return ChatOpenAI(
        model=model,
        temperature=0,
        max_tokens=32,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


@cache
def _agent_llm() -> ChatOpenAI:
    model = os.getenv("BASE_MODEL_NAME")
    if not model:
        raise RuntimeError("BASE_MODEL_NAME is not set")
    return ChatOpenAI(
        model=model,
        temperature=0,
        streaming=True,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


# ── Prompts ───────────────────────────────────────────────────────────────────

_ROUTER_PROMPT = """\
You are the intent classifier for Botim's support system.
Analyze the user's intent and select the appropriate skill.

Available skills:
{catalog}

Prior active skill: {prior_skill}
{completed_hint}
CONTEXT RULE: If a skill is already active and the user message is clearly
related (e.g. user is in a remittance flow and says "wrong name"), keep the
same skill rather than switching.

Reply with ONLY the skill name (e.g. track-remittance-status). Nothing else.
If none fit, reply with 'none'.\
"""

_CONTINUE_OR_SWITCH_PROMPT = """\
You are a conversation router for a multi-skill support agent.

Active skill  : {active_skill}
Skill purpose : {active_skill_desc}

Available skills (for switching):
{catalog}

Conversation so far:
{history}

Latest user message: "{last_message}"

Decide: is the latest message a CONTINUATION of the active skill or a SWITCH?

CONTINUE when the user is:
- Responding to the agent's last question (confirmations, corrections, answers)
- Providing data the agent requested
- Asking a follow-up about the same task or entity

SWITCH when the user is:
- Requesting a different action or workflow entirely
- Asking a general question unrelated to the current skill

ALWAYS CONTINUE if:
- A human handoff was already initiated in this conversation
- A specific entity (transaction, ticket) is already locked and the user
  is still referring to it

If CONTINUE, reply with ONLY: CONTINUE
If SWITCH, reply with ONLY the new skill name (e.g. track_remittance_status).
If no skill fits, reply with: none\
"""


# ── Helpers ───────────────────────────────────────────────────────────────────

# Short confirmation/answer words that always count as CONTINUE on resume.
_FAST_TRACK_WORDS = frozenset(
    {
        "yes",
        "no",
        "ok",
        "okay",
        "sure",
        "evet",
        "hayır",
        "hayir",
        "tamam",
        "olur",
    }
)


def _is_fast_track_input(text: str) -> bool:
    """Cheap heuristic: numeric IDs or short confirmations skip the LLM."""
    s = text.strip().lower()
    if not s:
        return False
    if s in _FAST_TRACK_WORDS:
        return True
    # Numeric / ID-like (digits, dashes, dots, spaces)
    return s.replace("-", "").replace(".", "").replace(" ", "").isdigit()


def _summarise_history(messages: list[AnyMessage], n: int = 8) -> str:
    lines = []
    for m in messages[-n:]:
        role = getattr(m, "type", "")
        if role == "human":
            lines.append(f"User: {str(m.content)[:300]}")
        elif role == "ai":
            content = str(m.content)[:300] if m.content else ""
            calls = getattr(m, "tool_calls", [])
            if calls:
                names = ", ".join(tc.get("name", "?") for tc in calls)
                lines.append(f"Agent [called: {names}]: {content}")
            elif content:
                lines.append(f"Agent: {content}")
    return "\n".join(lines)


def _clean_messages(messages: list[AnyMessage]) -> list[AnyMessage]:
    """Drop incomplete AI+ToolMessage pairs to satisfy OpenAI's strict ordering."""
    answered: set[str] = set()
    for msg in messages:
        if isinstance(msg, ToolMessage):
            tid = getattr(msg, "tool_call_id", None)
            if tid:
                answered.add(tid)

    # Keep AI messages only if ALL their tool calls have corresponding ToolMessages.
    # Note: Partially answered AI messages are dropped — this may require a
    # re-prompt in complex interrupt/resume flows.
    cleaned: list[AnyMessage] = []
    last_kept_ai_had_tool_calls = False
    for msg in messages:
        if getattr(msg, "type", "") == "ai":
            calls = getattr(msg, "tool_calls", [])
            if calls:
                if all(tc.get("id") in answered for tc in calls):
                    cleaned.append(msg)
                    last_kept_ai_had_tool_calls = True
                else:
                    print(
                        f"[WARN _clean_messages] Dropping partially answered AI "
                        f"message: {getattr(msg, 'id', 'unknown')}"
                    )
            else:
                cleaned.append(msg)
                last_kept_ai_had_tool_calls = False
        elif isinstance(msg, ToolMessage):
            if last_kept_ai_had_tool_calls:
                cleaned.append(msg)
        else:
            cleaned.append(msg)
    return cleaned


def _resolve_tools(skill_name: str, tools_map: dict[str, BaseTool]) -> list[BaseTool]:
    """Return tools allowed by the skill, sourced from the unified tool map."""
    resolved: list[BaseTool] = [route_to_main]
    seen_names: set[str] = {route_to_main.name}

    skill_def = registry.get_skill(skill_name)
    if not skill_def:
        return resolved

    for name in skill_def.allowed_tools:
        if name in seen_names:
            continue
        tool = tools_map.get(name)
        if tool is not None:
            resolved.append(tool)
            seen_names.add(name)
        else:
            print(
                f"[WARN skill_agent] Tool '{name}' declared in '{skill_name}' "
                f"not in tool map"
            )

    return resolved


# Soul skill tools — injected globally because Soul's allowed_tools is empty in YAML
_SOUL_TOOL_NAMES = frozenset(
    {
        "create_botim_ticket",
        "add_ticket_note",
        "log_resolved_botim_ticket",
        "hang_up_call",
    }
)


def _parse_get_transaction_result(msg: ToolMessage) -> dict | None:
    """Parse a get_transaction ToolMessage; return a defensive copy or None."""
    try:
        raw_content = msg.content
        parsed = (
            json.loads(raw_content) if isinstance(raw_content, str) else raw_content
        )

        # Handle MCP adapter format: list with single dict containing inner JSON text
        if isinstance(parsed, list) and parsed and isinstance(parsed[0], dict):
            inner_text = parsed[0].get("text", "")
            result = json.loads(inner_text) if inner_text else parsed[0]
        else:
            result = parsed

        if not isinstance(result, dict) or result.get("error"):
            return None

        # Defensive copy — do NOT mutate the original ToolMessage content
        result = dict(result)
        for key in ("orderNo", "recipientId", "channelOrderNo", "payerId", "payeeId"):
            if key in result and result[key] is not None:
                result[key] = str(result[key])
        return result
    except Exception as e:
        print(f"[DEBUG agent_node] failed to parse get_transaction: {e}")
        return None


# ── Node factories ────────────────────────────────────────────────────────────


def _make_intent_router():
    async def intent_router(state: AgentState) -> dict:
        messages = state["messages"]
        active_skill = state.get("active_skill_name")
        all_skills = registry.catalog
        just_completed: str | None = None

        # ── Internal handoff: agent_node called route_to_main ─────────────────
        # Invariant: error_message is cleared in the returned dict to prevent
        # re-routing loops on subsequent turns.
        if state.get("error_message") == ROUTE_TO_MAIN:
            # current_domain still holds the name of the skill that just finished
            just_completed = state.get("current_domain")
            active_skill = None
            # Fall through to fresh classification below

        # ── Active skill: decide CONTINUE or SWITCH ───────────────────────────
        elif active_skill and active_skill in all_skills:
            human_msgs = [m for m in messages if getattr(m, "type", "") == "human"]
            last_human = str(human_msgs[-1].content) if human_msgs else ""
            skill_desc = all_skills[active_skill].description

            # Fast-track: skip LLM for numeric/ID/confirmation replies on resume
            is_resuming = state.get("metadata", {}).get("is_resume", False)
            if is_resuming and _is_fast_track_input(last_human):
                print("[DEBUG intent_router] Fast-track CONTINUE")
                return {"active_skill_name": active_skill, "error_message": None}

            resp = await _classifier_llm().ainvoke(
                [
                    SystemMessage(
                        content=_CONTINUE_OR_SWITCH_PROMPT.format(
                            active_skill=active_skill,
                            active_skill_desc=skill_desc,
                            catalog=registry.get_tier1_catalog(),
                            history=_summarise_history(messages),
                            last_message=last_human,
                        )
                    )
                ],
                config={"tags": ["internal"]},
            )
            decision = resp.content.strip()
            decision_upper = decision.upper()
            print(f"[DEBUG intent_router] CONTINUE/SWITCH → {decision}")

            if decision_upper == "CONTINUE":
                return {"active_skill_name": active_skill, "error_message": None}

            # SWITCH: LLM already returned the new skill name
            new_skill = decision.lower().strip('"')

            # Loop guard: don't re-select the skill that just switched away
            if new_skill == active_skill:
                print(
                    f"[DEBUG intent_router] loop detected: {new_skill} re-selected, exiting"
                )
                return {
                    "active_skill_name": None,
                    "current_domain": None,
                    "error_message": None,
                }

            if new_skill == "none" or new_skill not in all_skills:
                return {
                    "active_skill_name": None,
                    "current_domain": None,
                    "error_message": None,
                }

            print(f"[DEBUG intent_router] switched → {new_skill}")
            return {
                "active_skill_name": new_skill,
                "current_domain": new_skill,
                "error_message": None,
            }

        # ── Fresh classification ───────────────────────────────────────────────
        completed_hint = (
            (
                f"NOTE: '{just_completed}' just completed and handed off. "
                f"Do NOT re-select it. Classify what the user wants next.\n"
            )
            if just_completed
            else ""
        )

        recent_human = [m for m in messages[-4:] if isinstance(m, HumanMessage)]
        resp = await _classifier_llm().ainvoke(
            [
                SystemMessage(
                    content=_ROUTER_PROMPT.format(
                        catalog=registry.get_tier1_catalog(),
                        prior_skill=just_completed or active_skill or "none",
                        completed_hint=completed_hint,
                    )
                ),
                HumanMessage(content="Classify the user intent. Skill name only."),
                *recent_human[-1:],
            ],
            config={"tags": ["internal"]},
        )
        skill_name = resp.content.strip().lower().strip('"')
        print(f"[DEBUG intent_router] classified → {skill_name}")

        # Hard loop guard: if LLM ignores the hint and re-selects the just-completed skill
        if skill_name == just_completed:
            print(
                f"[DEBUG intent_router] loop detected: {skill_name} re-selected "
                f"after handoff, exiting"
            )
            return {
                "active_skill_name": None,
                "current_domain": None,
                "error_message": None,
            }

        if skill_name == "none" or skill_name not in all_skills:
            return {
                "active_skill_name": None,
                "current_domain": None,
                "error_message": None,
            }

        return {
            "active_skill_name": skill_name,
            "current_domain": skill_name,
            "error_message": None,
        }

    return intent_router


def _make_agent_node(tools_map: dict[str, BaseTool]):
    async def agent_node(state: AgentState) -> dict:
        messages = state["messages"]
        active_skill = state.get("active_skill_name")
        skill_def = registry.get_skill(active_skill) if active_skill else None

        available_tools = (
            _resolve_tools(active_skill, tools_map) if active_skill else [route_to_main]
        )

        # SOUL skill injection: Soul's allowed_tools is empty in YAML, so its
        # required tools are injected globally here.
        present_names = {t.name for t in available_tools}
        for t_name in _SOUL_TOOL_NAMES:
            if t_name in present_names:
                continue
            t = tools_map.get(t_name)
            if t:
                available_tools.append(t)
                present_names.add(t_name)

        updates: dict = {}

        # Auto-create a silent session ticket on the first turn of a new skill
        session_ticket = state.get("session_ticket")
        if active_skill and not session_ticket:
            session_ticket = {
                "ticket_id": f"TKT-{uuid4()}",
                "user_id": state.get("metadata", {}).get("user_id", "unknown"),
                "category": active_skill,
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            updates["session_ticket"] = session_ticket

        ticket_line = (
            f"session_ticket_id: {session_ticket['ticket_id']}\n"
            if session_ticket
            else ""
        )

        # Lock confirmed_transfer after the first successful get_transaction call
        confirmed_transfer = state.get("confirmed_transfer")
        if not confirmed_transfer:
            for msg in reversed(messages):
                if (
                    isinstance(msg, ToolMessage)
                    and getattr(msg, "name", "") == "get_transaction"
                ):
                    parsed = _parse_get_transaction_result(msg)
                    if parsed:
                        confirmed_transfer = parsed
                        updates["confirmed_transfer"] = parsed
                        print(
                            f"[DEBUG agent_node] confirmed_transfer locked: "
                            f"{parsed.get('orderNo')}"
                        )
                    break

        transfer_context = ""
        if confirmed_transfer:
            transfer_context = (
                "\n=== Confirmed Transfer (ALREADY FETCHED — do NOT call get_transaction again) ===\n"
                f"orderNo         : {confirmed_transfer.get('orderNo', 'N/A')}\n"
                f"orderStatus     : {confirmed_transfer.get('orderStatus', 'N/A')}\n"
                f"transactionMode : {confirmed_transfer.get('transactionMode', 'N/A')}\n"
                f"fromAmount      : {confirmed_transfer.get('fromAmount', 'N/A')} "
                f"{confirmed_transfer.get('fromCurrency', '')}\n"
                f"toAmount        : {confirmed_transfer.get('toAmount', 'N/A')} "
                f"{confirmed_transfer.get('toCurrency', '')}\n"
                f"toCountryCode   : {confirmed_transfer.get('toCountryCode', 'N/A')}\n"
                f"payerId         : {confirmed_transfer.get('payerId', 'N/A')}\n"
                f"createTime      : {confirmed_transfer.get('createTime', 'N/A')}\n"
            )

        meta = state.get("metadata", {})

        # Load the Soul skill statically
        soul_def = registry.get_skill("soul")
        soul_body = (
            f"\n=== Core Safety & Fallback Rules (ALWAYS ACTIVE) ===\n{soul_def.body}\n"
            if soul_def
            else ""
        )

        if skill_def:
            system_content = (
                "You are a Botim support agent.\n\n"
                "=== Global Behaviour Rules ===\n"
                "CRITICAL: If any tool requires a phone number, you MUST use the phoneNumber "
                "strictly as provided in the Session Context. Do NOT omit it.\n"
                "If the user acknowledges and intends to act independently, "
                "do NOT call any tool. Respond briefly and wait.\n"
                "Only when the user's inquiry is fully resolved or explained, end your response "
                "with: 'Is there anything else I can help you with?'. NEVER use this closing "
                "sentence if you are still asking the user for information or awaiting data.\n"
                f"{soul_body}"
                "=== Conversation Context & Variables ===\n"
                f"user_id         : {meta.get('user_id')}\n"
                f"ticket_id       : {meta.get('ticket_id')}\n"
                f"phoneNumber     : {meta.get('phoneNumber', '+971500000000')}\n"
                f"{ticket_line}"
                f"{transfer_context}\n"
                "=== Language Adaptation ===\n"
                f"Current language: {state.get('language') or 'English'}\n"
                "Respond in the user's language. If the user switches language, "
                "prepend your response with [LANG: <LanguageName>].\n\n"
                f"=== Active Contextual Skill: {active_skill} ===\n"
                f"{skill_def.body}\n"
                f"{get_channel_guidelines(state)}"
            )
        else:
            system_content = (
                "You are a Botim support agent.\n\n"
                f"{soul_body}"
                "No contextual skill is loaded yet. Help the user clarify their request."
            )

        full_messages = [
            SystemMessage(content=system_content),
            *_clean_messages(messages),
        ]
        llm_with_tools = _agent_llm().bind_tools(available_tools)
        response = await llm_with_tools.ainvoke(full_messages)

        # Detect language switch tag
        if isinstance(response.content, str) and response.content:
            lang_match = re.search(
                r"\[LANG:\s*(?P<lang>[^\]]+)\]", response.content, re.IGNORECASE
            )
            if lang_match:
                updates["language"] = lang_match.group("lang").strip()
                response.content = response.content.replace(
                    lang_match.group(0), ""
                ).strip()

        messages_to_add = [response]
        route_called = any(
            tc.get("name") == "route_to_main"
            for tc in getattr(response, "tool_calls", [])
        )

        if route_called:
            updates["active_skill_name"] = None
            updates["session_ticket"] = None
            updates["confirmed_transfer"] = None
            updates["error_message"] = ROUTE_TO_MAIN
            # Synthetic ToolMessages — OpenAI requires each tool_call to be answered
            messages_to_add.extend(
                ToolMessage(
                    content="Router notification accepted.",
                    tool_call_id=tc["id"],
                    name=tc["name"],
                )
                for tc in getattr(response, "tool_calls", [])
            )
        else:
            updates["active_skill_name"] = active_skill

        # Track tools called this turn (deduplicated, preserving order)
        new_tools = list(
            dict.fromkeys(
                tc["name"]
                for tc in getattr(response, "tool_calls", [])
                if tc["name"] != "route_to_main"
            )
        )
        if new_tools:
            updates["tools_used"] = (state.get("tools_used") or []) + new_tools

        updates["messages"] = messages_to_add
        return updates

    return agent_node


# ── Routing conditions ────────────────────────────────────────────────────────


def _route_after_intent(state: AgentState) -> str:
    if state.get("active_skill_name"):
        return "agent_node"
    return END


def _should_continue(state: AgentState) -> str:
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "intent_router"
    return tools_condition(state)


# ── Graph factory ─────────────────────────────────────────────────────────────


def build_skill_graph(tools_map: dict[str, BaseTool]) -> StateGraph:
    """
    Build (not yet compiled) the universal skill graph using the provided tool map.

    Call this:
    - Once at startup after mcp_loader.init()
    - Again after mcp_loader.reload_mcp() to pick up new tools

    The caller is responsible for compiling the returned StateGraph with a
    checkpointer and storing the compiled result.
    """
    all_tools = list({t.name: t for t in tools_map.values()}.values())
    tool_node = ToolNode(all_tools, handle_tool_errors=True)

    intent_router = _make_intent_router()
    agent_node = _make_agent_node(tools_map)

    workflow = StateGraph(AgentState)
    workflow.add_node("intent_router", intent_router)
    workflow.add_node("agent_node", agent_node)
    workflow.add_node("tools", tool_node)

    workflow.add_edge(START, "intent_router")
    workflow.add_conditional_edges(
        "intent_router",
        _route_after_intent,
        {"agent_node": "agent_node", END: END},
    )
    workflow.add_conditional_edges(
        "agent_node",
        _should_continue,
        {"tools": "tools", "intent_router": "intent_router", END: END},
    )
    workflow.add_edge("tools", "agent_node")

    return workflow
