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
