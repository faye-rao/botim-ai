"""
Shared cross-skill routing utilities.

Any subgraph skill that needs to hand back control to the Tier 1 router
imports from here instead of defining its own route_to_main.

Used by:
- Subgraph skills (e.g. remittance/subgraph.py)
- Main graph (graph.py) for detecting the sentinel after subgraph exit
"""

from __future__ import annotations
from langchain_core.tools import tool

# Sentinel value set in state.error_message to signal cross-skill routing.
ROUTE_TO_MAIN = "__ROUTE_TO_MAIN__"


@tool
def route_to_main(reason: str) -> dict:
    """Hands off the conversation to the main router when the user's request
    is outside the current skill's scope."""
    return {"routed": True}


def check_route_to_main(response) -> bool:
    """Check if an LLM response contains a route_to_main tool call.

    If found, invokes the tool (for LangChain tracking) and returns True.
    Subgraph nodes use this to detect out-of-scope requests and set the sentinel.
    """
    if not getattr(response, "tool_calls", None):
        return False
    for tc in response.tool_calls:
        if tc["name"] == "route_to_main":
            route_to_main.invoke(tc["args"])
            return True
    return False


async def route_to_main_node(state: dict) -> dict:
    """Marker node — the conversation will be handed back to the Tier 1 router.

    Add this as a node in any subgraph that supports cross-skill routing.
    Wire it to END in the subgraph; the main graph detects the sentinel
    and loops back to the router.
    """
    return {}
