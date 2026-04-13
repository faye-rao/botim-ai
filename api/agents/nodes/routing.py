from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage, AIMessage, ToolMessage
from ..state import AgentState
from ...skills.registry import registry
from ..routing import ROUTE_TO_MAIN
from langgraph.config import get_stream_writer
import os

ROUTER_PROMPT = """You are the orchestration router. Analyze the user's intent and select the appropriate specialist skill.

Available skills (Tier 1 Catalog):
{catalog}

Current active skill: {active_skill}

CONTEXT RULE:
The user may be mid-conversation. Use the current active skill as context when classifying ambiguous messages.
For example, if the user is in a remittance skill and says "change the name" or "wrong name",
interpret it in the context of the active skill's domain — not as a generic account request.

Respond ONLY with the skill name. If none fit clearly, respond with 'general' or your safest fallback.
"""


def resolve_handler(domain: str) -> str:
    """Determine which graph node handles a given domain.

    Returns the node name that route_after_intent would route to.
    Uses metadata.domain to group skills into families; skills in the same
    family share a single subgraph handler named 'skill_{family}'.

    This is the SINGLE source of truth for domain → handler mapping.
    Used by both route_after_intent (graph.py) and the SKILL LOCK / loop guard
    in route_node (this file).
    """
    skill_def = registry.get_skill(domain)
    if skill_def:
        family = skill_def.metadata.get("domain")
        if family:
            # Standard skill_agent families (no dedicated subgraph) are excluded
            handler = f"skill_{family}"
            # Only return the subgraph handler if it actually exists as a node.
            # We detect this by checking if at least one skill in the family has
            # skill_type != "standard" OR if the family is explicitly wired.
            # For simplicity: if ANY skill shares this family, it's a subgraph
            # if the family differs from "general" and "faq" (standard agent domains).
            # A cleaner approach: check if a compiled subgraph node is registered.
            if _has_subgraph_handler(family):
                return handler
    if domain in registry.get_subgraph_skills():
        return domain
    return "skill_agent"


def _has_subgraph_handler(family: str) -> bool:
    """Check if a domain family has a dedicated compiled subgraph handler.

    Returns True if any skill in the registry with this family is wired to a
    subgraph in the main graph (i.e., the family has a compiled handler node
    like 'skill_remittance'). We detect this by looking for skill_type == 'subgraph'
    or by checking the _SUBGRAPH_FAMILIES set which is populated by graph.py at startup.
    """
    return family in _SUBGRAPH_FAMILIES


# Populated by graph.py at startup via register_subgraph_family()
_SUBGRAPH_FAMILIES: set = set()


def register_subgraph_family(family: str):
    """Called by graph.py to register a domain family that has a compiled subgraph.
    This keeps the handler resolution generic and data-driven.
    """
    _SUBGRAPH_FAMILIES.add(family)


async def route_node(state: AgentState) -> dict:
    """Classifies user intent using Tier 1 catalog to find the target skill/domain."""
    print(f"[DEBUG route_node] ENTERED. current_domain={state.get('current_domain')}, error_message={state.get('error_message')}")

    if not state.get("messages"):
        return {"current_domain": "general", "error_message": None}

    current_domain = state.get("current_domain", "general")
    rerouting = state.get("error_message") == ROUTE_TO_MAIN

    last_message = state["messages"][-1]
    if not isinstance(last_message, HumanMessage) and not rerouting:
        return {"current_domain": current_domain, "error_message": None}

    # ── SKILL LOCK (generic): if current domain is handled by a subgraph,
    # keep routing there — the subgraph manages context internally.
    # Bypass when we're re-routing after route_to_main.
    current_handler = resolve_handler(current_domain)
    if not rerouting and current_handler != "skill_agent":
        print(f"[DEBUG route_node] SKILL LOCK → {current_domain} (handler={current_handler})")
        return {"current_domain": current_domain, "error_message": None}

    # ── Classify intent via LLM ──
    # When re-routing, clear context to avoid classifying back into the same domain.
    active_skill_context = "none" if rerouting else current_domain

    tier1_catalog = registry.get_tier1_catalog()
    system_msg = SystemMessage(content=ROUTER_PROMPT.format(
        catalog=tier1_catalog,
        active_skill=active_skill_context,
    ))

    context_messages = [
        msg for msg in state["messages"][-4:]
        if isinstance(msg, HumanMessage)
        or (isinstance(msg, AIMessage) and not getattr(msg, "tool_calls", None))
    ]
    if not context_messages:
        context_messages = [state["messages"][-1]]

    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )
    response = await llm.ainvoke([system_msg] + context_messages, config={"tags": ["internal"]})
    domain = response.content.strip().lower()
    print(f"[DEBUG route_node] LLM classified → {domain}")

    if not registry.get_skill(domain):
        domain = "general"

    previous_domain = current_domain if rerouting else None

    # ── LOOP GUARD (generic): if re-routing and the LLM stubbornly returns
    # the exact same domain that just rejected the message, fall back to general.
    if rerouting and previous_domain:
        if domain == previous_domain:
            print(f"[DEBUG route_node] LOOP GUARD: {previous_domain} → {domain} (loop detected) → general")
            domain = "general"

    print(f"[DEBUG route_node] FINAL → {domain}")

    try:
        writer = get_stream_writer()
        writer({"type": "domain", "content": domain})
    except RuntimeError:
        pass

    return {"current_domain": domain, "error_message": None}