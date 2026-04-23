"""
Explicit mock tool registry — tools with no real MCP server backing.

Only tools that cannot be sourced from any configured MCP server live here.
Adding a real MCP server for any of these automatically takes precedence
because mcp_loader merges: {**mcp_tools, **MOCK_TOOLS} — MCP wins on name collision.
"""

import json
import os
import re
from datetime import datetime, timezone

from langchain_core.tools import tool, BaseTool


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
    if len(str(eid_digits)) != 4 or not str(eid_digits).isdigit():
        return {"verified": False, "error": "Must be exactly 4 digits."}
    if str(eid_digits) == "0000":
        return {"verified": False, "match": False}
    return {"verified": True, "match": True}


_KB_STOP_WORDS = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "could",
    "should", "may", "might", "can", "shall", "for", "and", "nor", "but",
    "or", "yet", "so", "in", "on", "at", "to", "from", "by", "with",
    "about", "into", "through", "during", "before", "after", "above",
    "below", "between", "out", "off", "over", "under", "again", "further",
    "then", "once", "here", "there", "when", "where", "why", "how", "all",
    "each", "every", "both", "few", "more", "most", "other", "some", "such",
    "no", "not", "only", "own", "same", "than", "too", "very", "just",
    "because", "as", "until", "while", "of", "that", "this", "what",
    "which", "who", "whom", "its", "you", "your", "i", "me", "my", "we",
    "use", "get", "need", "want", "like", "know", "make", "take",
    "botim", "app", "please", "help", "tell", "support",
}

_KB_PATH = os.path.join(
    os.path.dirname(__file__), "..", "skills", "local", "bottim_global_faq", "botim-faqs.json"
)


@tool
def query_knowledge_base(user_query: str) -> list[str]:
    """Search the Botim knowledge base and return top matching FAQ answers."""
    try:
        with open(_KB_PATH, "r", encoding="utf-8") as f:
            entries = json.load(f)
    except Exception:
        return []

    q_clean = re.sub(r"[^\w\s]", "", user_query.lower())
    words = [w for w in q_clean.split() if len(w) > 2 and w not in _KB_STOP_WORDS]
    if not words:
        return []

    min_score = max(1 if len(words) == 1 else 2, len(words) * 0.5)
    scored = []
    for entry in entries:
        searchable = (entry.get("question", "") + " " + entry.get("answer", "")).lower()
        score = sum(1 for w in words if w in searchable)
        if score >= min_score:
            scored.append((score, entry.get("answer", "")))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [answer for _, answer in scored[:3]]


# Registry — the single source of truth for mock tools.
# Keys must match exactly what SKILL.md allowed-tools declares.
MOCK_TOOLS: dict[str, BaseTool] = {
    "hang_up_call":         hang_up_call,
    "push_csat_widget":     push_csat_widget,
    "verify_eid_digits":    verify_eid_digits,
    "query_knowledge_base": query_knowledge_base,
}
