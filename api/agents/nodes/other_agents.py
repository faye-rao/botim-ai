import os
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from api.skills.registry import registry
from ...agents.prompts import SystemPromptSet
from ..utils import skill_resolver, skill_executor
from dotenv import load_dotenv
from pathlib import Path
load_dotenv(Path(__file__).resolve().parent.parent / ".env")


async def other_agent_route_node(state: dict) -> dict:
    state = state.copy()
    if not state.get("messages"):
        state["current_domain"] = "general"
        return state

    last_message = state["messages"][-1]
    if not isinstance(last_message, HumanMessage):
        state["current_domain"] = state.get("current_domain", "general")
        return state

    # for multi turn process
    current_domain = state.get("current_domain")
    if current_domain and registry.get_skill(current_domain):
        return state 

    catalog_xml = registry.get_tier1_catalog()
    llm = ChatOpenAI(
        model="gpt-4o-mini",
        base_url=os.getenv("CORE42_BASE_URL", "https://api.core42.ai/v1/"),
        api_key=os.getenv("CORE42_API_KEY"),
        temperature=0,
    )

    response = await llm.ainvoke([
        SystemMessage(content=SystemPromptSet.other_agents_route_prompt.format(catalog=catalog_xml)),
        last_message,
    ])

    domain = response.content.strip().lower()
    if not registry.get_skill(domain):
        domain = "general"

    state["current_domain"] = domain
    return state


# other nodes
skill_resolver_node = skill_resolver
skill_execution_node = skill_executor