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
    All intermediate AIMessages and ToolMessages are persisted to state.
    """
    state = state.copy()
    active_skill = state.get("active_skill")
    messages = state.get("messages", [])

    if not active_skill:
        return state

    allowed_tools = active_skill.get("allowed_tools", [])
    lc_tools = [t for t in (wrap_as_lc_tool(name) for name in allowed_tools) if t]

    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
        temperature=0,
    )
    llm_with_tools = llm.bind_tools(lc_tools) if lc_tools else llm

    sys_msg = SystemMessage(content=active_skill["body"])
    current_messages = [sys_msg] + messages
    tools_used = []

    while True:
        response = await llm_with_tools.ainvoke(current_messages)
        current_messages.append(response)

        if not response.tool_calls:
            break

        for tc in response.tool_calls:
            fn = resolve_tool(tc["name"])
            if fn:
                result = (
                    await fn(**tc["args"])
                    if inspect.iscoroutinefunction(fn)
                    else fn(**tc["args"])
                )
                tools_used.append(tc["name"])
            else:
                result = {"error": f"Tool '{tc['name']}' not found."}

            current_messages.append(
                ToolMessage(
                    content=str(result),
                    tool_call_id=tc["id"],
                )
            )

    # Persist all new messages (AIMessage + ToolMessages + final response)
    # Slice off sys_msg and original messages, keep only what was added
    new_messages = current_messages[1 + len(messages):]
    state["messages"] = messages + new_messages
    state["tools_used"] = tools_used

    return state