import os
import inspect
from jinja2 import Template, TemplateError
from langchain_openai import ChatOpenAI
from langchain_core.messages import SystemMessage, ToolMessage, HumanMessage
from langchain_core.tools import tool as lc_tool
from api.skills.registry import registry
from api.agents.state import get_channel_guidelines
from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parent.parent / ".env")


def resolve_tool(tool_name: str):
    """
    Resolves a tool function by name from registry.local_tools.
    Tools are auto-registered from each skill's scripts/mock_tools.py at startup.
    """
    fn = registry.local_tools.get(tool_name)
    if fn is None:
        print(f"Warning: Could not resolve tool '{tool_name}'")
    return fn


from langchain_core.tools import tool as lc_tool, BaseTool


def wrap_as_lc_tool(tool_name: str):
    """Wraps a plain function as a LangChain tool, preserving docstring and signature."""
    fn = resolve_tool(tool_name)
    if fn is None:
        return None
    if isinstance(fn, BaseTool):
        return fn
    return lc_tool(fn)


def render_skill_body(body: str, context: dict) -> str:
    """Render Jinja2 template variables in a skill body using runtime context."""
    try:
        return Template(body).render(**context)
    except TemplateError:
        return body


async def skill_agent(state: dict) -> dict:
    """
    Combined skill resolver + executor for standard (non-subgraph) skills.

    1. Loads the Tier 2 skill definition from the registry based on current_domain
    2. Renders the skill body with Jinja2 (state.metadata context)
    3. Binds allowed tools to the LLM
    4. Runs the agentic tool-call loop until a final response
    """
    state = state.copy()
    domain = state.get("current_domain", "general")
    skill_def = registry.get_skill(domain)

    if not skill_def:
        return state

    # ── Resolve skill definition ──────────────────────────────────────────────
    context = state.get("metadata", {})
    rendered_body = render_skill_body(skill_def.body, context)

    state["metadata"] = {
        **context,
        "skill_name": skill_def.name,
        "skill_version": skill_def.metadata.get("version", "unknown"),
    }
    state["active_skill"] = {
        "name": skill_def.name,
        "body": rendered_body,
        "allowed_tools": skill_def.allowed_tools,
    }

    state["active_skill_name"] = skill_def.name

    # ── Execute skill ─────────────────────────────────────────────────────────
    messages = state.get("messages", [])
    allowed_tools = skill_def.allowed_tools
    lc_tools = [t for t in (wrap_as_lc_tool(name) for name in allowed_tools) if t]

    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
        temperature=0,
    )
    llm_with_tools = llm.bind_tools(lc_tools) if lc_tools else llm

    sys_msg = SystemMessage(content=rendered_body + get_channel_guidelines(state))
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
                if isinstance(fn, BaseTool):
                    result = (
                        await fn.ainvoke(tc["args"])
                        if hasattr(fn, "ainvoke")
                        else fn.invoke(tc["args"])
                    )
                elif inspect.iscoroutinefunction(fn):
                    result = await fn(**tc["args"])
                else:
                    result = fn(**tc["args"])
                tools_used.append(tc["name"])
            else:
                result = {"error": f"Tool '{tc['name']}' not found."}

            current_messages.append(
                ToolMessage(
                    content=str(result),
                    tool_call_id=tc["id"],
                )
            )

    new_messages = current_messages[1 + len(messages):]
    state["messages"] = messages + new_messages
    state["tools_used"] = tools_used

    return state
