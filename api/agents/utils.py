import os
import importlib
from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage
from api.skills.registry import registry
from dotenv import load_dotenv

load_dotenv()

TOOLS_MODULE = "api.skills.tools"


def resolve_tool(tool_name: str):
    """
    Dynamically imports a tool function by name from api/skills/tools/.
    "queryKnowledgeBase" → api.skills.tools.query_knowledge_base.queryKnowledgeBase
    """
    module_name = ""
    for i, ch in enumerate(tool_name):
        if ch.isupper() and i > 0:
            module_name += "_"
        module_name += ch.lower()

    try:
        module = importlib.import_module(f"{TOOLS_MODULE}.{module_name}")
        return getattr(module, tool_name)
    except (ModuleNotFoundError, AttributeError) as e:
        print(f"Warning: Could not load tool '{tool_name}': {e}")
        return None


async def skill_resolver(state: dict) -> dict:
    """Loads the Tier 2 skill definition into state based on current_domain."""
    domain = state.get("current_domain", "general")
    skill_def = registry.get_skill(domain)

    state = state.copy()
    if skill_def:
        state["active_skill"] = {
            "name": getattr(skill_def, "name", domain),
            "body": getattr(skill_def, "body", ""),
            "allowed_tools": getattr(skill_def, "allowed_tools", []),
        }
    else:
        state["active_skill"] = None
    return state


async def skill_executor(state: dict) -> dict:
    """Runs allowed tools and generates LLM response using skill body + tool results."""
    active_skill = state.get("active_skill")
    messages = state.get("messages", [])

    if not active_skill:
        return {"messages": []}

    # Get last user message
    user_query = ""
    for msg in reversed(messages):
        if isinstance(msg, HumanMessage):
            user_query = msg.content
            break

    # Resolve and run allowed tools
    allowed_tools = active_skill.get("allowed_tools", [])
    tools_used = []
    tool_results = []

    for tool_name in allowed_tools:
        tool_fn = resolve_tool(tool_name)
        if tool_fn and user_query:
            results = tool_fn(user_query)
            tools_used.append(tool_name)
            tool_results.extend(results)

    # Inject skill body + tool results as System Message
    skill_body = active_skill["body"]
    if tool_results:
        skill_body += "\n\n<tool_results>\n" + "\n---\n".join(tool_results) + "\n</tool_results>"

    sys_msg = SystemMessage(content=skill_body)

    llm = ChatOpenAI(
        model="gpt-4o-mini",
        base_url=os.getenv("CORE42_BASE_URL", "https://api.core42.ai/v1/"),
        api_key=os.getenv("CORE42_API_KEY"),
        temperature=0,
    )

    response = await llm.ainvoke([sys_msg] + messages)

    return {"messages": [response], "tools_used": tools_used}