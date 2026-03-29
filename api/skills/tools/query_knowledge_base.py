"""
tools/query_knowledge_base.py
Searches the Botim knowledge base and returns matching context.
"""

import json
import os


KB_PATH = os.path.join(os.path.dirname(__file__), "..", "local", "faq", "botim-faqs.json")


def _load_kb() -> list[dict]:
    """Load knowledge base entries from JSON file."""
    with open(KB_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def query_knowledge_base(user_query: str) -> list[str]:
    """
    Search the Botim knowledge base and return the top 3 closest matching answers.

    Args:
        query: User question or search keywords.

    Returns:
        List of answer strings, ranked by relevance. Max 3 results.
    """
    entries = _load_kb()
    q_lower = user_query.lower()
    words = [w for w in q_lower.split() if len(w) > 2]

    if not words:
        return []

    scored = []
    for entry in entries:
        searchable = " ".join([
            entry.get("question", ""),
            entry.get("answer", ""),
            entry.get("QA", ""),
        ]).lower()

        # Score = number of matching words
        score = sum(1 for w in words if w in searchable)

        if score > 0:
            scored.append((score, entry.get("answer", "")))

    # Sort by score descending, return top 3 answers
    scored.sort(key=lambda x: x[0], reverse=True)
    return [answer for _, answer in scored[:3]]