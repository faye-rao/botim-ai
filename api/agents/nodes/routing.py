"""
Tier 1 intent router — classifies user intent and sets current_domain.

In the universal-skill-agent architecture there are no domain family subgraphs.
Every skill is handled by the single skill_agent subgraph, which manages
its own CONTINUE / SWITCH logic internally.

route_node responsibility:
  - On first message (no active domain): LLM classifies → sets current_domain.
  - When re-routing after route_to_main: LLM re-classifies with cleared context.
  - Otherwise: pass current_domain through without another LLM call (the
    skill subgraph's intent_router handles CONTINUE/SWITCH from here on).
"""

from __future__ import annotations
from functools import cache
import os

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from langgraph.config import get_stream_writer

from ...skills.registry import registry
from ..routing import ROUTE_TO_MAIN
from ..state import AgentState


@cache
def _router_llm() -> ChatOpenAI:
    # Tier-1 router replies with a single skill name (or 'general'). Use
    # CLASSIFIER_MODEL_NAME if set; otherwise fall back to BASE_MODEL_NAME.
    return ChatOpenAI(
        model=os.getenv("CLASSIFIER_MODEL_NAME") or os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        max_tokens=32,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


ROUTER_PROMPT = """\
You are the orchestration router. Analyze the user's intent and select the appropriate skill.

Available skills (Tier 1 Catalog):
{catalog}

Current active skill: {active_skill}

CONTEXT RULE:
The user may be mid-conversation. Use the current active skill as context when
classifying ambiguous messages. For example, if the user is in a remittance flow
and says "change the name" or "wrong name", classify it in that domain context.

Respond ONLY with the skill name. If none fit clearly, respond with 'general'.
"""


async def route_node(state: AgentState) -> dict:
    """Classify user intent and set current_domain."""
    print(
        f"[DEBUG route_node] current_domain={state.get('current_domain')}, error_message={state.get('error_message')}"
    )

    if not state.get("messages"):
        return {"current_domain": "general", "error_message": None}

    current_domain = state.get("current_domain", "general")
    rerouting = state.get("error_message") == ROUTE_TO_MAIN

    last_message = state["messages"][-1]

    # Pass-through: active domain exists and this is not a re-route signal.
    # The skill subgraph's intent_router handles CONTINUE/SWITCH from here.
    if not rerouting and current_domain and current_domain != "general":
        if not isinstance(last_message, HumanMessage):
            return {"current_domain": current_domain, "error_message": None}
        # Let the LLM only re-classify if the message looks like a topic switch
        # (heuristic: short pass-through; subgraph handles the full decision)
        print(f"[DEBUG route_node] PASS-THROUGH → {current_domain}")
        return {"current_domain": current_domain, "error_message": None}

    # Re-routing or no domain set: classify from scratch
    active_skill_context = "none" if rerouting else current_domain

    tier1_catalog = registry.get_tier1_catalog()
    system_msg = SystemMessage(
        content=ROUTER_PROMPT.format(
            catalog=tier1_catalog,
            active_skill=active_skill_context,
        )
    )

    context_messages = [
        msg
        for msg in state["messages"][-4:]
        if isinstance(msg, HumanMessage)
        or (isinstance(msg, AIMessage) and not getattr(msg, "tool_calls", None))
    ]
    if not context_messages:
        # Fallback: find the last human message — never use a ToolMessage as
        # fallback since OpenAI rejects it without a preceding tool_calls AI message.
        human_msgs = [m for m in state["messages"] if isinstance(m, HumanMessage)]
        context_messages = [human_msgs[-1]] if human_msgs else []

    response = await _router_llm().ainvoke(
        [system_msg, *context_messages], config={"tags": ["internal"]}
    )
    domain = response.content.strip().lower()
    print(f"[DEBUG route_node] LLM classified → {domain}")

    if not registry.get_skill(domain):
        domain = "general"

    # Loop guard: re-routing back to same domain → fall through to general
    if rerouting and domain == current_domain:
        print(f"[DEBUG route_node] LOOP GUARD: {domain} → general")
        domain = "general"

    print(f"[DEBUG route_node] FINAL → {domain}")

    try:
        writer = get_stream_writer()
        writer({"type": "domain", "content": domain})
    except RuntimeError:
        pass

    return {"current_domain": domain, "error_message": None}
