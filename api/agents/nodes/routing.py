from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage
from ..state import AgentState
from ...skills.registry import registry
from langgraph.config import get_stream_writer
import os 


ROUTER_PROMPT = """You are the orchestration router. Analyze the user's intent and select the appropriate specialist skill.
Available skills (Tier 1 Catalog):
{catalog}

Respond ONLY with the name of the skill domain (e.g. 'remittance', 'faq', 'general'). 
If none fit clearly, respond with 'general' or your safest fallback.
"""

async def route_node(state: AgentState) -> dict:
    """Classifies user intent using Tier 1 catalog to find the target skill/domain."""
    if not state.get("messages"):
        return {"current_domain": "general"}
        
    last_message = state["messages"][-1]
    if not isinstance(last_message, HumanMessage):
        return {"current_domain": state.get("current_domain", "general")}
        
    tier1_catalog = registry.get_tier1_catalog()
    system_msg = SystemMessage(content=ROUTER_PROMPT.format(catalog=tier1_catalog))
    
    llm = ChatOpenAI(model=os.getenv("BASE_MODEL_NAME"), 
                     temperature=0,
                     base_url=os.getenv("CORE42_BASE_URL"),
                     api_key=os.getenv("CORE42_API_KEY"),)
    response = await llm.ainvoke([system_msg, last_message], config={"tags": ["internal"]})
    
    domain = response.content.strip().lower()
    # Basic normalization (fallback if registry doesn't recognize)
    if not registry.get_skill(domain):
        domain = "general"
    
    writer = get_stream_writer()
    writer({"type": "domain", "content": domain})
    return {"current_domain": domain}

async def skill_resolver_node(state: AgentState) -> dict:
    """Updates active_skill in state with the Tier 2 definition of the chosen domain."""
    domain = state.get("current_domain", "general")
    skill_def = registry.get_skill(domain)
    
    if skill_def:
        active_skill = {
            "name": skill_def.name,
            "body": skill_def.body,
            "allowed_tools": skill_def.allowed_tools
        }
        return {"active_skill": active_skill}
    return {"active_skill": None}
