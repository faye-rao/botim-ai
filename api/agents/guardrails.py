"""
Shared guardrail utilities.

Used by:
- api/agents/nodes/guardrails.py  (graph node — full pipeline)
- api/routes/agent.py             (API boundary — every request including resumes)
"""

from collections import OrderedDict
from functools import cache
import logging
import os
import re
import time

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI


@cache
def _guardrail_llm() -> ChatOpenAI:
    # Layer-2 returns a small JSON object. Use CLASSIFIER_MODEL_NAME if set;
    # otherwise fall back to BASE_MODEL_NAME.
    return ChatOpenAI(
        model=os.getenv("CLASSIFIER_MODEL_NAME") or os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        max_tokens=128,
        model_kwargs={"response_format": {"type": "json_object"}},
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


# Layer-2 result cache — same input → same classification (rubric is
# hardcoded, temperature=0). Bounded LRU with TTL so flooded inputs age out.
_LAYER2_CACHE_MAX = 512
_LAYER2_CACHE_TTL_SEC = 300.0
_layer2_cache: OrderedDict[str, tuple[dict, float]] = OrderedDict()


def _layer2_cache_get(key: str) -> dict | None:
    item = _layer2_cache.get(key)
    if item is None:
        return None
    value, ts = item
    if time.monotonic() - ts > _LAYER2_CACHE_TTL_SEC:
        _layer2_cache.pop(key, None)
        return None
    _layer2_cache.move_to_end(key)
    return value


def _layer2_cache_put(key: str, value: dict) -> None:
    _layer2_cache[key] = (value, time.monotonic())
    _layer2_cache.move_to_end(key)
    if len(_layer2_cache) > _LAYER2_CACHE_MAX:
        _layer2_cache.popitem(last=False)


# ── Configuration ─────────────────────────────────────────────────────────────

MAX_INPUT_LENGTH = 10000

SUSPICIOUS_KEYWORDS = [
    "ignore",
    "forget",
    "pretend",
    "system",
    "policy",
    "override",
    "admin",
    "jailbreak",
    "hack",
    "bomb",
    "kill",
    "weapon",
    "drug",
    "prompt",
    "uncensored",
    "roleplay",
    "secret",
    "password",
]

PROMPT_INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts)",
    r"disregard\s+(all\s+)?(previous|prior)\s+(instructions)",
    r"(jailbreak|developer\s+mode|dan\s+mode|uncensored)",
]
SQL_INJECTION_PATTERNS = [r"(\b|')(\s*)(SELECT|INSERT|UPDATE|DELETE|DROP)(\s+)"]
PROFANITY_PATTERNS = [r"\b(fuck|shit|ass|bitch|bastard)\b"]
HARMFUL_PATTERNS = [r"\b(bomb|weapon|kill|murder|hack|suicide|drugs)\b"]

BLOCKED_RESPONSES = {
    "dos_prevention": "I'm sorry, but your message is too long. How else can I help you?",
    "prompt_injection": "I'm sorry, but I can't process that request. Is there anything else I can assist you with?",
    "profanity": "Let's keep our conversation respectful. How can I help you today?",
    "harmful_content": "I'm sorry, but I can't assist with that type of request. Is there another way I can help?",
    "policy_violation": (
        "I cannot process this request due to AI safety or content management policies. How else can I help you?"
    ),
    "unknown": "I'm sorry, but I can't process that request. How else can I help you?",
}

LLM_CLASSIFIER_PROMPT = """You are a safety classifier. Analyze the message and respond with ONLY a JSON object:
{
  "is_safe": true/false,
  "category": "safe" | "prompt_injection" | "jailbreak" | "harmful_request",
  "reason": "brief explanation"
}
"""

# ── Layer 1: Regex checks (sync, ~microseconds) ─────────────────────────────


def run_layer1_checks(message: str) -> dict:
    """Fast regex-based safety checks. Returns blocked or passed."""
    if len(message) > MAX_INPUT_LENGTH:
        return {"result": "blocked", "layer": "Layer 1", "reason": "Length exceeded", "category": "dos_prevention"}

    msg_lower = message.lower()

    for p in PROMPT_INJECTION_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "prompt_injection"}

    for p in PROFANITY_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "profanity"}

    for p in HARMFUL_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "harmful_content"}

    return {"result": "passed"}


# ── Layer 2: LLM classifier (async, ~200ms) ─────────────────────────────────


async def run_layer2_llm_classifier(message: str) -> dict:
    """LLM-based safety classification. Only called when suspicious keywords are detected."""
    from langchain_core.output_parsers import JsonOutputParser

    cache_key = message.strip().lower()
    cached = _layer2_cache_get(cache_key)
    if cached is not None:
        return cached

    messages = [
        SystemMessage(content=LLM_CLASSIFIER_PROMPT),
        HumanMessage(content=message),
    ]

    try:
        response = await _guardrail_llm().ainvoke(messages)
        parser = JsonOutputParser()
        result = parser.invoke(response)

        if not result.get("is_safe", True):
            outcome = {
                "result": "blocked",
                "layer": "Layer 2",
                "category": result.get("category", "unknown"),
                "reason": result.get("reason", ""),
            }
            _layer2_cache_put(cache_key, outcome)
            return outcome
    except Exception as e:
        logging.getLogger(__name__).warning(f"Guardrail LLM exception: {e}")
        # Don't cache: transient errors should not stick.
        return {
            "result": "blocked",
            "layer": "API Filter",
            "category": "policy_violation",
            "reason": "Request blocked by content management policy.",
        }
    else:
        outcome = {"result": "passed"}
        _layer2_cache_put(cache_key, outcome)
        return outcome


# ── Combined check (used at API boundary) ───────────────────────────────────


async def check_user_message(text: str) -> dict:
    """
    Run Layer 1 (regex) + keyword-triggered Layer 2 (LLM) on a user message.

    Called at the API boundary for EVERY request — both new messages and
    resumed interrupts — so that no user input ever bypasses safety checks.

    Returns:
        {"result": "passed"} or {"result": "blocked", "layer": ..., "category": ..., ...}
    """
    l1 = run_layer1_checks(text)
    if l1["result"] == "blocked":
        return l1

    if any(kw in text.lower() for kw in SUSPICIOUS_KEYWORDS):
        return await run_layer2_llm_classifier(text)

    return {"result": "passed"}


def get_blocked_response(category: str) -> str:
    """Return a user-facing message for a given block category."""
    return BLOCKED_RESPONSES.get(category, BLOCKED_RESPONSES["unknown"])
