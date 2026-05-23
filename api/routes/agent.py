from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import logging
import time

_STREAM_CHUNK_TUPLE3 = 3
_STREAM_CHUNK_TUPLE2 = 2

from fastapi import APIRouter, FastAPI, HTTPException  # noqa: E402
from fastapi.responses import StreamingResponse  # noqa: E402
from langchain_core.messages import AIMessageChunk, HumanMessage  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from ..agents.graph import create_graph, generate_mermaid_from_graph  # noqa: E402
from ..agents.guardrails import check_user_message, get_blocked_response  # noqa: E402
from ..core import mcp_loader  # noqa: E402
from ..memory.checkpointer import (  # noqa: E402
    close_checkpointer,
    get_checkpointer,
    init_checkpointer,
)
from ..skills.registry import registry  # noqa: E402
from ..skills.token_manager import token_manager  # noqa: E402
from ..tracing.langfuse_setup import get_langfuse_handler  # noqa: E402


router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger(__name__)


def log_guardrail_blocked(
    user_id: str,
    session_id: str,
    ticket_id: str,
    user_input: str,
    blocked_msg: str,
    category: str,
    details: dict,
) -> None:
    """Log a guardrail block as a trace in Langfuse using CallbackHandler."""
    import uuid

    tags = ["guardrail_blocked", category]
    if ticket_id:
        tags.append(ticket_id)
    handler = get_langfuse_handler(
        user_id=user_id,
        session_id=session_id,
        tags=tags,
    )
    if handler is None:
        return
    run_id = uuid.uuid4()
    try:
        handler.on_chain_start(
            {"name": "guardrail_blocked"},
            {"input": user_input},
            run_id=run_id,
            metadata={
                "langfuse_user_id": user_id,
                "langfuse_session_id": session_id,
                "langfuse_tags": tags,
                "category": category,
            },
            tags=tags,
        )
        handler.on_chain_end(
            {"output": blocked_msg, "category": category, "details": details},
            run_id=run_id,
        )
        # Flush so the trace arrives before the HTTP response is returned.
        client = getattr(handler, "_langfuse_client", None) or getattr(
            handler, "langfuse", None
        )
        if client and hasattr(client, "flush"):
            client.flush()
    except Exception as exc:  # never crash the API due to tracing
        logger.warning("Langfuse guardrail trace failed: %s", exc)


# ── Compiled graph (rebuilt on hot-reload) ────────────────────────────────────
_compiled_graph = None


def _build_and_store_graph():
    """Compile the graph from the current tool map and store it."""
    global _compiled_graph
    checkpointer = get_checkpointer()
    workflow = create_graph(mcp_loader.get_tools_map())
    _compiled_graph = workflow.compile(checkpointer=checkpointer)
    logger.info("Agent graph compiled — ready")


def _get_graph():
    if _compiled_graph is None:
        raise RuntimeError("Agent graph not initialised — lifespan may not have run")
    return _compiled_graph


# ── Lifespan ──────────────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting up Botim AI...")

    await init_checkpointer()
    registry.scan_skills()
    await token_manager.start()
    await mcp_loader.init()

    _build_and_store_graph()

    yield

    logger.info("Shutting down...")
    await mcp_loader.stop()
    await token_manager.stop()
    await close_checkpointer()


# ── Request / response models ─────────────────────────────────────────────────


class InvokeRequest(BaseModel):
    user_input: str
    user_id: str
    ticket_id: str
    session_id: str | None = None
    is_admin: bool = False
    input_channel: str = "text"
    is_resume: bool = False


# ── Shared helpers ────────────────────────────────────────────────────────────


def _build_thread_id(request: InvokeRequest) -> str:
    """Stable thread_id; fall back to 'default' instead of literal 'None'."""
    return f"{request.user_id}::{request.ticket_id}::{request.session_id or 'default'}"


def _make_input_state(request: InvokeRequest, thread_id: str) -> dict:
    return {
        "messages": [
            HumanMessage(
                content=request.user_input,
                additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()},
            )
        ],
        "metadata": {
            "thread_id": thread_id,
            "user_id": request.user_id,
            "ticket_id": request.ticket_id,
            "channel": "API",
            "is_admin": request.is_admin,
            "input_channel": request.input_channel,
            "is_resume": request.is_resume,
        },
    }


async def _resolve_payload(
    agent_graph,
    input_state: dict,
    config: dict,
    is_resume: bool = False,
):
    """
    Resolve the starting payload for the graph.

    CRITICAL: Always include the new user message in the payload. LangGraph's
    message reducer will append it to existing checkpointed state. Returning
    `None` to "resume" silently drops the new user input — that bug caused
    multi-turn flows to hang on the second user message.

    - Brand-new conversation → return full input_state (messages + metadata).
    - Existing session       → return only the new message; reducer appends it.
    """
    new_message_payload = {"messages": input_state["messages"]}

    # Fast path: client confirmed an existing session
    if is_resume:
        logger.debug("ResolvePayload: is_resume=True, appending new message")
        return new_message_payload

    # Otherwise check the checkpointer
    try:
        state = await agent_graph.aget_state(config)
        if state.values:
            logger.debug(
                "ResolvePayload: existing state found (%d msgs), appending new message",
                len(state.values.get("messages", [])),
            )
            return new_message_payload
    except Exception as e:
        logger.error("ResolvePayload: state check failed, starting fresh: %s", e)

    logger.debug("ResolvePayload: no prior state, starting new conversation")
    return input_state


# ── Chat endpoint ─────────────────────────────────────────────────────────────


@router.post("/chat")
async def chat_endpoint(request: InvokeRequest):
    thread_id = _build_thread_id(request)
    input_state = _make_input_state(request, thread_id)

    langfuse_session = request.session_id or thread_id
    langfuse_handler = get_langfuse_handler(
        user_id=request.user_id,
        session_id=langfuse_session,
        tags=["chat", request.ticket_id],
    )
    config = {
        "configurable": {"thread_id": thread_id},
        "metadata": {
            "langfuse_user_id": request.user_id,
            "langfuse_session_id": langfuse_session,
            "langfuse_tags": ["chat", request.ticket_id],
        },
    }
    if langfuse_handler:
        config["callbacks"] = [langfuse_handler]

    try:
        agent_graph = _get_graph()

        guard_coro = check_user_message(request.user_input)
        payload_coro = _resolve_payload(
            agent_graph, input_state, config, request.is_resume
        )
        guard, payload = await asyncio.gather(guard_coro, payload_coro)

        if guard["result"] == "blocked":
            blocked_msg = get_blocked_response(guard.get("category", "unknown"))

            log_guardrail_blocked(
                user_id=request.user_id,
                session_id=langfuse_session,
                ticket_id=request.ticket_id,
                user_input=request.user_input,
                blocked_msg=blocked_msg,
                category=guard.get("category", "unknown"),
                details=guard.get("details", {}),
            )

            return {
                "response": blocked_msg,
                "domain": None,
                "guardrail": guard,
                "thread_id": thread_id,
            }

        output_state = await agent_graph.ainvoke(payload, config=config)

        messages = output_state.get("messages", [])
        response_text = messages[-1].content if messages else "No response generated."
        return {
            "response": response_text,
            "domain": output_state.get("current_domain"),
            "guardrail": output_state.get("guardrail_result"),
            "thread_id": thread_id,
        }
    except Exception as e:
        logger.error("Error in /chat for thread %s: %s", thread_id, e, exc_info=True)
        raise HTTPException(
            status_code=500, detail="Agent execution fault encountered"
        ) from e


# ── Streaming chat endpoint ───────────────────────────────────────────────────


@router.post("/chat/stream")
async def chat_stream_endpoint(request: InvokeRequest):
    thread_id = _build_thread_id(request)

    async def event_generator() -> AsyncGenerator[str, None]:
        input_state = _make_input_state(request, thread_id)
        input_state["metadata"]["channel"] = "API_SSE"

        langfuse_session = request.session_id or thread_id
        langfuse_handler = get_langfuse_handler(
            user_id=request.user_id,
            session_id=langfuse_session,
            tags=["chat_stream", request.ticket_id],
        )
        config = {
            "configurable": {"thread_id": thread_id},
            "metadata": {
                "langfuse_user_id": request.user_id,
                "langfuse_session_id": langfuse_session,
                "langfuse_tags": ["chat_stream", request.ticket_id],
            },
        }
        if langfuse_handler:
            config["callbacks"] = [langfuse_handler]

        try:
            agent_graph = _get_graph()

            setup_start = time.perf_counter()
            guard_coro = check_user_message(request.user_input)
            payload_coro = _resolve_payload(
                agent_graph, input_state, config, request.is_resume
            )
            guard, payload = await asyncio.gather(guard_coro, payload_coro)
            guard_and_setup_ms = round((time.perf_counter() - setup_start) * 1000)

            if request.is_admin:
                output_status = "Blocked" if guard["result"] == "blocked" else "Passed"
                _node_end_payload = json.dumps(
                    {
                        "node": "guard_and_setup",
                        "duration_ms": guard_and_setup_ms,
                        "output": output_status,
                    }
                )
                yield f"event: node_end\ndata: {_node_end_payload}\n\n"

            if guard["result"] == "blocked":
                blocked_msg = get_blocked_response(guard.get("category", "unknown"))

                log_guardrail_blocked(
                    user_id=request.user_id,
                    session_id=langfuse_session,
                    ticket_id=request.ticket_id,
                    user_input=request.user_input,
                    blocked_msg=blocked_msg,
                    category=guard.get("category", "unknown"),
                    details=guard.get("details", {}),
                )

                mermaid = (
                    "graph TD\n  __start__:::first\n  guardrails[guardrails]\n  __end__:::last\n"
                    "  __start__ --> guardrails\n  guardrails --> __end__\n"
                    "  classDef default fill:#f2f0ff,line-height:1.2\n"
                    "  classDef first fill-opacity:0\n  classDef last fill:#bfb6fc"
                )
                yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid})}\n\n"
                yield f"event: token\ndata: {json.dumps({'token': blocked_msg})}\n\n"
                _done_payload = json.dumps(
                    {
                        "response": blocked_msg,
                        "domain": None,
                        "user_id": request.user_id,
                        "blocked": True,
                    }
                )
                yield f"event: done\ndata: {_done_payload}\n\n"
                return

            interrupted = False
            last_node_end = time.perf_counter()
            executed_nodes = []
            node_outputs = {}
            current_domain = None

            def _display_name(node_name: str) -> str:
                if current_domain and node_name in ("agent_node", "skill_agent"):
                    return f"{current_domain}_agent"
                return node_name

            async for chunk in agent_graph.astream(
                payload,
                config=config,
                stream_mode=["updates", "messages", "custom", "tasks"],
                subgraphs=True,
            ):
                ns = ()
                if isinstance(chunk, tuple) and len(chunk) == _STREAM_CHUNK_TUPLE3:
                    ns, chunk_type, data = chunk
                    parsed_chunk = {"type": chunk_type, "data": data}
                elif isinstance(chunk, tuple) and len(chunk) == _STREAM_CHUNK_TUPLE2:
                    ns, parsed_chunk = chunk
                else:
                    parsed_chunk = chunk

                chunk_type = parsed_chunk["type"]

                if chunk_type == "messages":
                    msg, metadata = parsed_chunk["data"]
                    if (
                        isinstance(msg, AIMessageChunk)
                        and msg.content
                        and "internal" not in metadata.get("tags", [])
                    ):
                        yield f"event: token\ndata: {json.dumps({'token': msg.content})}\n\n"

                elif chunk_type == "custom":
                    data = parsed_chunk["data"]
                    dtype = data.get("type")
                    if dtype == "template_message":
                        yield f"event: token\ndata: {json.dumps({'token': data['content']})}\n\n"
                    elif dtype == "domain":
                        current_domain = data["content"]
                        yield f"event: domain\ndata: {json.dumps({'domain': current_domain})}\n\n"
                    elif dtype == "ticket_info":
                        _card = json.dumps(
                            {
                                "type": "card",
                                "card_type": "ticket",
                                "data": data["ticket_data"],
                            }
                        )
                        yield f"event: block\ndata: {_card}\n\n"
                    elif dtype == "transfer_card":
                        _card = json.dumps(
                            {
                                "type": "card",
                                "card_type": "order",
                                "data": data["card_data"],
                            }
                        )
                        yield f"event: block\ndata: {_card}\n\n"
                    elif dtype == "satisfaction":
                        _card = json.dumps(
                            {"type": "card", "card_type": "satisfaction", "data": {}}
                        )
                        yield f"event: block\ndata: {_card}\n\n"
                    elif dtype == "jumplink":
                        _card = json.dumps(
                            {
                                "type": "card",
                                "card_type": "jumplink",
                                "jumplink": {
                                    "url": data["url"],
                                    "linktype": data["linktype"],
                                },
                                "title": "You will be directed to a relevant Botim page.",
                            }
                        )
                        yield f"event: block\ndata: {_card}\n\n"
                    elif dtype == "node_output":
                        node_outputs[data["node"]] = data["content"]

                elif chunk_type == "updates":
                    data = parsed_chunk["data"]
                    if "__interrupt__" in data:
                        interrupted = True
                        yield f"event: interrupt\ndata: {json.dumps(data['__interrupt__'][0].value)}\n\n"
                    elif request.is_admin:
                        now = time.perf_counter()
                        duration_ms = round((now - last_node_end) * 1000)
                        last_node_end = now
                        for node_name, node_data in data.items():
                            renamed = _display_name(node_name)
                            executed_nodes.append({"ns": ns, "node": renamed})
                            clean_ns = ns[0].split(":")[0] if ns else ""
                            display_node = (
                                f"{clean_ns}:{renamed}" if clean_ns else renamed
                            )
                            node_end_data: dict = {
                                "node": display_node,
                                "duration_ms": duration_ms,
                            }

                            output = node_outputs.pop(node_name, None)
                            if output is not None:
                                node_end_data["output"] = output

                            if node_name in ("agent_node",) and isinstance(
                                node_data, dict
                            ):
                                tool_calls = [
                                    {"tool": tc.get("name"), "args": tc.get("args", {})}
                                    for msg in node_data.get("messages", [])
                                    for tc in getattr(msg, "tool_calls", [])
                                ]
                                if tool_calls:
                                    node_end_data["tool_calls"] = tool_calls
                                    executed_nodes.extend(
                                        {
                                            "ns": ns,
                                            "node": tc["tool"],
                                            "type": "tool_call",
                                        }
                                        for tc in tool_calls
                                    )

                            elif node_name == "tools" and isinstance(node_data, dict):
                                tools_info = []
                                for msg in node_data.get("messages", []):
                                    if hasattr(msg, "name") and hasattr(
                                        msg, "tool_call_id"
                                    ):
                                        content = (
                                            msg.content
                                            if isinstance(msg.content, str)
                                            else json.dumps(msg.content)
                                        )
                                        tools_info.append(
                                            {"tool": msg.name, "result": content}
                                        )
                                if tools_info:
                                    node_end_data["tools"] = tools_info

                            yield f"event: node_end\ndata: {json.dumps(node_end_data)}\n\n"

            mermaid_str = generate_mermaid_from_graph(executed_nodes)
            yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid_str})}\n\n"

            if not interrupted:
                final_state = await agent_graph.aget_state(config)
                values = final_state.values or {}
                messages = values.get("messages", [])
                response_text = (
                    messages[-1].content if messages else "No response generated."
                )
                guardrail = values.get("guardrail_result") or {}
                _done_payload = json.dumps(
                    {
                        "response": response_text,
                        "domain": values.get("current_domain", "general"),
                        "user_id": request.user_id,
                        "blocked": guardrail.get("result") == "blocked",
                    }
                )
                yield f"event: done\ndata: {_done_payload}\n\n"

        except Exception as e:
            logger.error(
                "Error in /chat/stream for thread %s: %s", thread_id, e, exc_info=True
            )
            yield f"event: error\ndata: {json.dumps({'error': str(e), 'user_id': request.user_id})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


# ── Hot-reload endpoints ──────────────────────────────────────────────────────


@router.post("/admin/reload/skills")
async def reload_skills_endpoint():
    """
    Re-scan the skills/local/ directory and validate all declared tools.

    Use after dropping a new SKILL.md folder or editing an existing one.
    Does NOT reconnect MCP servers or rebuild the graph.
    """
    summary = mcp_loader.reload_skills()
    return {
        "status": "ok",
        "skills_reloaded": len(summary),
        "skills": summary,
    }


@router.post("/admin/reload/mcp")
async def reload_mcp_endpoint():
    """
    Re-read mcp_servers.json, reconnect all MCP servers, rebuild tool map,
    and recompile the agent graph.

    Use after adding a new MCP server entry to mcp_servers.json.
    """
    tools_summary = await mcp_loader.reload_mcp()
    _build_and_store_graph()
    return {
        "status": "ok",
        "tools_reloaded": tools_summary["count"],
        "tools": tools_summary["tools"],
    }
