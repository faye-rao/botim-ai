"""
FAQ skill — mock tool implementations.
These return hardcoded/dummy data for development and testing.
Will be replaced by real API integrations or MCP server in production.
"""

import json
import os
import re
from datetime import datetime, timezone

# ── estimate_fee ─────────────────────────────────────────────────────────────

_FEE_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 0.012,
    ("AED", "PKR"): 0.015,
    ("AED", "PHP"): 0.018,
    ("AED", "BDT"): 0.020,
    ("AED", "LKR"): 0.022,
    ("AED", "NPR"): 0.025,
    ("AED", "USD"): 0.008,
    ("AED", "GBP"): 0.010,
}

_DEFAULT_FEE_RATE = 0.030


def estimate_fee(
    dest_currency: str,
    amount: float,
    source_currency: str = "AED",
) -> dict:
    """
    Estimate the handling fee for a remittance route.

    Args:
        dest_currency:   Receiving currency code (e.g. "INR").
        amount:          Transfer amount in source currency.
        source_currency: Sending currency code. Defaults to "AED".

    Returns:
        dict with fee_amount and current_time.
    """
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FEE_RATES.get(route, _DEFAULT_FEE_RATE)
    fee_amount = round(amount * rate, 2)
    return {
        "fee_amount": fee_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }


# ── estimate_fx ──────────────────────────────────────────────────────────────

_FX_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 22.65,
    ("AED", "PKR"): 77.80,
    ("AED", "PHP"): 15.42,
    ("AED", "BDT"): 29.55,
    ("AED", "LKR"): 83.10,
    ("AED", "NPR"): 36.20,
    ("AED", "USD"): 0.272,
    ("AED", "GBP"): 0.215,
    ("AED", "EUR"): 0.250,
    ("AED", "SGD"): 0.368,
}

_DEFAULT_FX_RATE = 1.0


def estimate_fx(
    dest_currency: str,
    amount: float = 1.0,
    source_currency: str = "AED",
) -> dict:
    """
    Estimate the exchange rate and converted amount for a remittance route.

    Args:
        dest_currency:   Receiving currency code (e.g. "INR").
        amount:          Transfer amount in source currency. Defaults to 1.0.
        source_currency: Sending currency code. Defaults to "AED".

    Returns:
        dict with rate, converted_amount, and current_time.
    """
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FX_RATES.get(route, _DEFAULT_FX_RATE)
    converted_amount = round(amount * rate, 2)
    return {
        "rate": rate,
        "converted_amount": converted_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }


# ── query_knowledge_base ────────────────────────────────────────────────────

KB_PATH = os.path.join(os.path.dirname(__file__), "..", "botim-faqs.json")

_STOP_WORDS = {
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

_RELEVANCE_THRESHOLD = 0.5


def _load_kb() -> list[dict]:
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
    words = [w for w in q_clean.split() if len(w) > 2 and w not in _STOP_WORDS]

    if not words:
        return []

    min_score = max(1 if len(words) == 1 else 2, len(words) * _RELEVANCE_THRESHOLD)

    scored = []
    for entry in entries:
        searchable = (entry.get("question", "") + " " + entry.get("answer", "")).lower()
        score = sum(1 for w in words if w in searchable)
        if score >= min_score:
            scored.append((score, entry.get("answer", "")))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [answer for _, answer in scored[:3]]