"""
Explicit mock tool registry — tools with no real MCP server backing.

Only tools that cannot be sourced from any configured MCP server live here.
Adding a real MCP server for any of these automatically takes precedence
because mcp_loader merges: {**mcp_tools, **MOCK_TOOLS} — MCP wins on name collision.
"""

from __future__ import annotations
from datetime import datetime, timezone

from langchain_core.tools import BaseTool, tool

_EID_DIGIT_LENGTH = 4


@tool
def hang_up_call(conversation_id: str) -> dict:
    """Releases resources and explicitly terminates the call for voice channels."""
    if not conversation_id:
        return {"error": "conversation_id is required."}
    return {
        "status": "success",
        "action": "call_terminated",
        "conversation_id": conversation_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@tool
def push_csat_widget(widget_type: str, conversation_id: str) -> dict:
    """Triggers a channel-appropriate CSAT widget bound to the conversation."""
    if not conversation_id:
        return {"error": "conversation_id is required to bind the CSAT score."}
    return {
        "status": "success",
        "widget_type": widget_type,
        "conversation_id": conversation_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@tool
def verify_eid_digits(user_id: str, eid_digits: str) -> dict:
    """Verifies the last 4 digits of the user's Emirates ID for L2 auth."""
    if len(str(eid_digits)) != _EID_DIGIT_LENGTH or not str(eid_digits).isdigit():
        return {"verified": False, "error": "Must be exactly 4 digits."}
    if str(eid_digits) == "0000":
        return {"verified": False, "match": False}
    return {"verified": True, "match": True}


# Registry — the single source of truth for mock tools.
# Keys must match exactly what SKILL.md allowed-tools declares.
MOCK_TOOLS: dict[str, BaseTool] = {
    "hang_up_call": hang_up_call,
    "push_csat_widget": push_csat_widget,
    "verify_eid_digits": verify_eid_digits,
}
