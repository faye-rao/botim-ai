from typing import Annotated, Any, Dict, List, Optional
from typing_extensions import TypedDict
from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages

class AgentState(TypedDict):
    # Appends and deduplicates messages by message ID
    messages: Annotated[list[AnyMessage], add_messages]
    
    # Set by the routing layer 
    current_domain: str
    
    # Active skill loaded from the registry (Tier 2)
    active_skill: Optional[Dict[str, Any]]
    
    # History of tools invoked in this session
    tools_used: List[str]
    
    # The result of the guardrail pass
    guardrail_result: Optional[Dict[str, Any]]
    
    # Immutable session info read by nodes
    metadata: Dict[str, Any]
    
    # User's cross-ticket profile logic
    user_profile: Optional[Dict[str, Any]]

    # Set by subgraph skills to signal cross-skill routing (e.g. ROUTE_TO_MAIN)
    error_message: Optional[str]


VOICE_GUIDELINES = (
    "IMPORTANT — Voice Mode Instructions:\n"
    "The user is interacting via voice. Your response will be read aloud by a TTS engine.\n"
    "- Keep responses short and conversational (2-3 sentences max per turn).\n"
    "- Never use markdown formatting, bullet points, numbered lists, or tables.\n"
    "- Never use special characters, asterisks, or emoji.\n"
    "- Spell out abbreviations and symbols (say 'US dollars' not 'USD', 'around' not '~').\n"
    "- Use natural spoken phrasing. Avoid dense information dumps.\n"
    "- When presenting transfer details, narrate them naturally "
    "(e.g. 'I found a transfer of 500 dirhams to J. D., sent on April 3rd') "
    "instead of listing fields.\n"
    "\n"
    "Audio tags for expressive TTS:\n"
    "You may insert any of the following audio tags inline to shape how the TTS engine "
    "delivers the line. Use them sparingly — at most one or two per response, and only "
    "when the emotion or pacing genuinely fits. Do not use them in every reply, do not "
    "stack them back to back, and never invent tags outside this list:\n"
    "  [warmly], [delighted], [thoughtful], [reassuring], [short pause], [long pause]\n"
    "Place the tag immediately before the words it should color, or where the pause "
    "should occur. Do not wrap the entire response in a tag and do not use brackets "
    "for anything other than these tags.\n"
    "\n"
    "Examples:\n"
    "  User: I just sent my first transfer, did it go through?\n"
    "  Assistant: [reassuring] Yes, your transfer of 200 dirhams to Sara went through "
    "a few minutes ago.\n"
    "\n"
    "  User: Thanks, you've been really helpful.\n"
    "  Assistant: [warmly] You're very welcome, glad I could help.\n"
    "\n"
    "  User: Why was my transfer delayed?\n"
    "  Assistant: [thoughtful] Let me check. [short pause] It looks like the recipient "
    "bank flagged it for an extra verification step.\n"
)


def get_channel_guidelines(state: dict) -> str:
    """Return voice-specific LLM guidelines if the session is in voice mode."""
    channel = state.get("metadata", {}).get("input_channel", "text")
    if channel == "voice":
        return VOICE_GUIDELINES
    return ""
