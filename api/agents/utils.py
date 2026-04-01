import os
import inspect
import importlib
from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, ToolMessage, HumanMessage
from langchain_core.tools import tool as lc_tool
from api.skills.registry import registry
from dotenv import load_dotenv
load_dotenv()

TOOLS_MODULE = "api.skills.tools"


def resolve_tool(tool_name: str):
    """
    Dynamically imports a tool function by name from api/skills/tools/.
    Tool name = module name = function name.
    """
    try:
        module = importlib.import_module(f"{TOOLS_MODULE}.{tool_name}")
        return getattr(module, tool_name)
    except (ModuleNotFoundError, AttributeError) as e:
        print(f"Warning: Could not load tool '{tool_name}': {e}")
        return None

def wrap_as_lc_tool(tool_name: str):
    """
    Wraps a plain function as a LangChain tool.
    Preserves original docstring and signature for LLM tool schema.
    """
    fn = resolve_tool(tool_name)
    if fn is None:
        return None
    return lc_tool(fn)

async def skill_resolver(state: dict) -> dict:
    """Loads the Tier 2 skill definition into state based on current_domain."""
    state = state.copy()
    domain = state.get("current_domain", "general")
    skill_def = registry.get_skill(domain)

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
    """
    LLM tool calling executor.
    LLM decides which tools to call and with what arguments.
    Supports multi-step tool use (tool call → result → final response).
    """
    state = state.copy()
    """
    LLM tool calling executor.
    LLM decides which tools to call and with what arguments.
    Supports multi-step tool use (tool call → result → final response).
    """
    state = state.copy()
    active_skill = state.get("active_skill")
    messages = state.get("messages", [])


    if not active_skill:
        return state
        return state

    allowed_tools = active_skill.get("allowed_tools", [])
    lc_tools = [t for t in (wrap_as_lc_tool(name) for name in allowed_tools) if t]

    lc_tools = [t for t in (wrap_as_lc_tool(name) for name in allowed_tools) if t]

    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME", "gpt-4o-mini"),
        base_url=os.getenv("CORE42_BASE_URL"),
        model=os.getenv("BASE_MODEL_NAME", "gpt-4o-mini"),
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
        temperature=0,
    )

    llm_with_tools = llm.bind_tools(lc_tools) if lc_tools else llm

    skill_body = active_skill["body"]
    sys_msg = SystemMessage(content=skill_body)

    # sadece son human mesajı
    #last_human_msg = next((m for m in reversed(messages) if isinstance(m, HumanMessage)), None)
    #current_messages = [sys_msg] + ([last_human_msg] if last_human_msg else [])
    current_messages = [sys_msg] + messages

    tools_used = []

    while True:
        response = await llm_with_tools.ainvoke(current_messages)

        if not response.tool_calls:
            break

        tool_results = []
        for tc in response.tool_calls:
            tool_name = tc["name"]
            tool_args = tc["args"]
            tool_id = tc["id"]

            fn = resolve_tool(tool_name)
            if fn:
                if inspect.iscoroutinefunction(fn):
                    result = await fn(**tool_args)
                else:
                    result = fn(**tool_args)
                tools_used.append(tool_name)
            else:
                result = {"error": f"Tool '{tool_name}' not found."}

            tool_results.append(
                ToolMessage(
                    content=str(result),
                    tool_call_id=tool_id,
                )
            )

        current_messages = current_messages + [response] + tool_results

    state["messages"] = messages + [response]
    state["tools_used"] = tools_used
    return state