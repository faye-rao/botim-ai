from typing import Annotated, Any

from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages
from typing_extensions import TypedDict


class AgentState(TypedDict):
    # Appends and deduplicates messages by message ID
    messages: Annotated[list[AnyMessage], add_messages]

    # Set by the routing layer
    current_domain: str

    # Active skill loaded from the registry (Tier 2)
    active_skill: dict[str, Any] | None

    active_skill_name: str | None

    # History of tools invoked in this session
    tools_used: list[str]

    # The result of the guardrail pass
    guardrail_result: dict[str, Any] | None

    # Immutable session info read by nodes
    metadata: dict[str, Any]

    # User's cross-ticket profile logic
    user_profile: dict[str, Any] | None

    # Set by subgraph skills to signal cross-skill routing (e.g. ROUTE_TO_MAIN)
    error_message: str | None

    # ── Universal skill agent fields ──────────────────────────────────────────
    # Locked after first successful get_transaction call — prevents re-fetching
    confirmed_transfer: dict[str, Any] | None

    # Silent ticket created at the start of each skill session
    session_ticket: dict[str, Any] | None

    # Active conversation language (auto-detected, defaults to English)
    language: str | None

    # Counts internal skill-to-skill hops within one skill_agent invocation
    internal_hop_count: int | None


VOICE_GUIDELINES = (
    "IMPORTANT — Voice Mode Instructions:\n"
    "The user is interacting via voice. Your response will be read aloud by a TTS engine.\n"
    "- Keep responses short and conversational (2-3 sentences max per turn).\n"
    "- Never use markdown formatting, bullet points, numbered lists, or tables.\n"
    "- Never use special characters, asterisks, or emoji.\n"
    "- Spell out abbreviations and symbols (say 'US dollars' not 'USD', 'around' not '~').\n"
    "- Use natural spoken phrasing. Avoid dense information dumps.\n"
    "- When presenting transfer details, narrate them naturally "
    "(e.g. April third, five hundred dirham, two thousand US dollars, etc.) "
    "instead of listing fields.\n"
    "**Important**: Keep your answer very concise"
)


def get_channel_guidelines(state: dict) -> str:
    """Return voice-specific LLM guidelines if the session is in voice mode."""
    channel = state.get("metadata", {}).get("input_channel", "text")
    if channel == "voice":
        return VOICE_GUIDELINES
    return ""

    # Ticket created silently at the start of each skill session (skill-oriented agent)
    session_ticket: dict[str, Any] | None
