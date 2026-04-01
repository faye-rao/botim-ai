import json
import os
import re

KB_PATH = os.path.join(os.path.dirname(__file__), "..", "local", "bottim_global_faq", "botim-faqs.json")

STOP_WORDS = {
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

RELEVANCE_THRESHOLD = 0.5


def _load_kb() -> list[dict]:
    """Load knowledge base entries from JSON file."""
    with open(KB_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def query_knowledge_base(user_query: str) -> list[str]:
    """
    Search the Botim knowledge base and return the top 3 closest matching answers.

    Args:
        user_query: User question or search keywords.
    Returns:
        List of answer strings, ranked by relevance. Max 3 results.
    """
    entries = _load_kb()
    q_clean = re.sub(r'[^\w\s]', '', user_query.lower())
    words = [w for w in q_clean.split() if len(w) > 2 and w not in STOP_WORDS]

    if not words:
        return []

    min_score = max(1 if len(words) == 1 else 2, len(words) * RELEVANCE_THRESHOLD)

    scored = []
    for entry in entries:
        searchable = (entry.get("question", "") + " " + entry.get("answer", "")).lower()

        score = sum(1 for w in words if w in searchable)
        if score >= min_score:
            scored.append((score, entry.get("answer", "")))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [answer for _, answer in scored[:3]]