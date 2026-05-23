"""
OpenAI-compatible /v1/chat/completions endpoint.

Provides a standard OpenAI Chat Completions interface on top of the existing
Botim AI agent graph.  Supports both non-streaming and streaming (SSE) modes.

Botim-specific metadata (ticket_id, session_id, is_admin, input_channel) can
be passed as extra fields in the request body — standard OpenAI clients simply
ignore them, while Botim-aware callers can include them for full functionality.

IMPORTANT: This endpoint uses the same stateful checkpointer as the legacy
/agent/chat/stream endpoint.  Each request sends only the last user message;
the checkpointer maintains full conversation history across turns.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import AsyncGenerator
from datetime import datetime, timezone

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from langchain_core.messages import AIMessageChunk, HumanMessage

from ..agents.graph import generate_mermaid_from_graph
from ..agents.guardrails import check_user_message, get_blocked_response
from ..core.openai_models import (
    ChatCompletionChunk,
    ChatCompletionChunkChoice,
    ChatCompletionChunkChoiceDelta,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatCompletionResponseChoice,
    ChatCompletionResponseChoiceMessage,
)
from ..tracing.langfuse_setup import get_langfuse_handler

# Import the compiled-graph accessor and resolve_payload from agent.py (single source of truth).
from .agent import _get_graph, _resolve_payload, log_guardrail_blocked

router = APIRouter(tags=["openai-compat"])
logger = logging.getLogger(__name__)

_MODEL_NAME = "botim-ai"

_STREAM_CHUNK_TUPLE3 = 3
_STREAM_CHUNK_TUPLE2 = 2


# ── Helpers ───────────────────────────────────────────────────────────────────


def _extract_metadata(request: ChatCompletionRequest) -> dict:
    """
    Pull Botim-specific metadata from extra fields on the request body.

    Callers may include these as top-level JSON keys alongside ``model``
    and ``messages``.  Standard OpenAI clients will simply omit them and
    the defaults below will be used.
    """
    extra = request.model_extra or {}
    user_id = extra.get("user_id") or request.user or "anonymous"
    ticket_id = extra.get("ticket_id", "openai-compat")
    session_id = extra.get("session_id")
    is_admin = extra.get("is_admin", False)
    input_channel = extra.get("input_channel", "text")
    return {
        "user_id": user_id,
        "ticket_id": ticket_id,
        "session_id": session_id,
        "is_admin": is_admin,
        "input_channel": input_channel,
    }


def _build_thread_id(meta: dict) -> str:
    return f"{meta['user_id']}::{meta['ticket_id']}::{meta['session_id'] or 'default'}"


def _make_completion_id() -> str:
    return f"chatcmpl-{uuid.uuid4().hex[:24]}"


def _now_unix() -> int:
    return int(time.time())


def _extract_last_user_message(request: ChatCompletionRequest) -> str:
    """Extract the last user message from the OpenAI messages array."""
    for msg in reversed(request.messages):
        if msg.role == "user":
            return msg.content
    return ""


# ── POST /v1/chat/completions ─────────────────────────────────────────────────


@router.post("/chat/completions")
async def openai_chat_completions(request: ChatCompletionRequest):
    """
    OpenAI-compatible chat completions endpoint.

    - ``stream: false``  → returns a ``ChatCompletionResponse``
    - ``stream: true``   → returns SSE chunks matching the OpenAI streaming spec

    Uses the same stateful checkpointer as the legacy endpoint.
    Only the last user message is sent; history is managed by LangGraph.
    """
    meta = _extract_metadata(request)
    thread_id = _build_thread_id(meta)
    completion_id = _make_completion_id()
    created = _now_unix()

    last_user_msg = _extract_last_user_message(request)

    # Build input_state identical to the legacy endpoint
    input_state = {
        "messages": [
            HumanMessage(
                content=last_user_msg,
                additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()},
            )
        ],
        "metadata": {
            "thread_id": thread_id,
            "user_id": meta["user_id"],
            "ticket_id": meta["ticket_id"],
            "channel": "OPENAI_COMPAT",
            "is_admin": meta["is_admin"],
            "input_channel": meta["input_channel"],
            "is_resume": False,
        },
    }

    langfuse_session = meta["session_id"] or thread_id
    langfuse_handler = get_langfuse_handler(
        user_id=meta["user_id"],
        session_id=langfuse_session,
        tags=["openai_compat", meta["ticket_id"]],
    )
    config = {
        "configurable": {"thread_id": thread_id},
        "metadata": {
            "langfuse_user_id": meta["user_id"],
            "langfuse_session_id": langfuse_session,
            "langfuse_tags": ["openai_compat", meta["ticket_id"]],
        },
    }
    if langfuse_handler:
        config["callbacks"] = [langfuse_handler]

    if request.stream:
        return StreamingResponse(
            _stream_generator(
                request, input_state, config, meta, completion_id, created
            ),
            media_type="text/event-stream",
        )

    return await _non_stream_response(
        request, input_state, config, meta, completion_id, created
    )


# ── Non-streaming ────────────────────────────────────────────────────────────


async def _non_stream_response(
    request: ChatCompletionRequest,
    input_state: dict,
    config: dict,
    meta: dict,
    completion_id: str,
    created: int,
) -> ChatCompletionResponse:
    agent_graph = _get_graph()

    last_user_msg = _extract_last_user_message(request)

    # Parity: same parallel guard + resolve_payload as agent.py /chat
    guard_coro = check_user_message(last_user_msg)
    payload_coro = _resolve_payload(
        agent_graph,
        input_state,
        config,
        input_state["metadata"].get("is_resume", False),
    )
    guard, payload = await asyncio.gather(guard_coro, payload_coro)

    if guard["result"] == "blocked":
        blocked_msg = get_blocked_response(guard.get("category", "unknown"))
        log_guardrail_blocked(
            user_id=meta["user_id"],
            session_id=meta.get("session_id") or "",
            ticket_id=meta["ticket_id"],
            user_input=last_user_msg,
            blocked_msg=blocked_msg,
            category=guard.get("category", "unknown"),
            details=guard.get("details", {}),
        )
        return ChatCompletionResponse(
            id=completion_id,
            created=created,
            model=_MODEL_NAME,
            choices=[
                ChatCompletionResponseChoice(
                    message=ChatCompletionResponseChoiceMessage(content=blocked_msg),
                    finish_reason="stop",
                )
            ],
        )

    output_state = await agent_graph.ainvoke(payload, config=config)
    messages = output_state.get("messages", [])
    response_text = messages[-1].content if messages else "No response generated."

    return ChatCompletionResponse(
        id=completion_id,
        created=created,
        model=_MODEL_NAME,
        choices=[
            ChatCompletionResponseChoice(
                message=ChatCompletionResponseChoiceMessage(content=response_text),
                finish_reason="stop",
            )
        ],
    )


# ── Streaming ─────────────────────────────────────────────────────────────────


async def _stream_generator(
    request: ChatCompletionRequest,
    input_state: dict,
    config: dict,
    meta: dict,
    completion_id: str,
    created: int,
) -> AsyncGenerator[str, None]:
    agent_graph = _get_graph()

    last_user_msg = _extract_last_user_message(request)

    # Parity: same parallel guard + resolve_payload as agent.py /chat/stream
    setup_start = time.perf_counter()
    guard_coro = check_user_message(last_user_msg)
    payload_coro = _resolve_payload(
        agent_graph,
        input_state,
        config,
        input_state["metadata"].get("is_resume", False),
    )
    guard, payload = await asyncio.gather(guard_coro, payload_coro)
    guard_and_setup_ms = round((time.perf_counter() - setup_start) * 1000)

    # Parity: emit guard_and_setup node_end for admin (same as agent.py L318-327)
    if meta.get("is_admin"):
        output_status = "Blocked" if guard["result"] == "blocked" else "Passed"
        _node_end_payload = json.dumps(
            {
                "node": "guard_and_setup",
                "duration_ms": guard_and_setup_ms,
                "output": output_status,
            }
        )
        yield f"event: node_end\ndata: {_node_end_payload}\n\n"

    # Parity: blocked guard handling (same as agent.py L329-359)
    if guard["result"] == "blocked":
        blocked_msg = get_blocked_response(guard.get("category", "unknown"))

        log_guardrail_blocked(
            user_id=meta["user_id"],
            session_id=meta.get("session_id") or "",
            ticket_id=meta["ticket_id"],
            user_input=last_user_msg,
            blocked_msg=blocked_msg,
            category=guard.get("category", "unknown"),
            details=guard.get("details", {}),
        )

        # Parity: agent.py emits graph → token → done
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
                "user_id": meta["user_id"],
                "blocked": True,
            }
        )
        yield f"event: done\ndata: {_done_payload}\n\n"

        # Also emit OpenAI-format chunk for SDK clients
        chunk = ChatCompletionChunk(
            id=completion_id,
            created=created,
            model=_MODEL_NAME,
            choices=[
                ChatCompletionChunkChoice(
                    delta=ChatCompletionChunkChoiceDelta(
                        role="assistant", content=blocked_msg
                    ),
                    finish_reason="stop",
                )
            ],
        )
        yield f"data: {chunk.model_dump_json()}\n\n"
        yield "data: [DONE]\n\n"
        return

    # Send the initial role chunk (OpenAI streaming protocol)
    role_chunk = ChatCompletionChunk(
        id=completion_id,
        created=created,
        model=_MODEL_NAME,
        choices=[
            ChatCompletionChunkChoice(
                delta=ChatCompletionChunkChoiceDelta(role="assistant"),
            )
        ],
    )
    yield f"data: {role_chunk.model_dump_json()}\n\n"

    interrupted = False
    has_streamed_tokens = False
    last_node_end = time.perf_counter()
    executed_nodes = []
    node_outputs = {}
    current_domain = None

    def _display_name(node_name: str) -> str:
        if current_domain and node_name in ("agent_node", "skill_agent"):
            return f"{current_domain}_agent"
        return node_name

    try:
        async for chunk in agent_graph.astream(
            payload,
            config=config,
            stream_mode=["updates", "messages", "custom", "tasks"],
            subgraphs=True,
        ):
            # Parse the stream tuple
            ns = ()
            if isinstance(chunk, tuple) and len(chunk) == _STREAM_CHUNK_TUPLE3:
                ns, chunk_type, data = chunk
                parsed_chunk = {"type": chunk_type, "data": data}
            elif isinstance(chunk, tuple) and len(chunk) == _STREAM_CHUNK_TUPLE2:
                ns, parsed_chunk = chunk
            else:
                parsed_chunk = chunk

            # Parity: direct dict access like agent.py L387
            chunk_type = parsed_chunk["type"]

            # Parity: same message handling as agent.py L389-396
            if chunk_type == "messages":
                msg, metadata = parsed_chunk["data"]
                if (
                    isinstance(msg, AIMessageChunk)
                    and msg.content
                    and "internal" not in metadata.get("tags", [])
                ):
                    has_streamed_tokens = True
                    # OpenAI-format chunk
                    content_chunk = ChatCompletionChunk(
                        id=completion_id,
                        created=created,
                        model=_MODEL_NAME,
                        choices=[
                            ChatCompletionChunkChoice(
                                delta=ChatCompletionChunkChoiceDelta(
                                    content=msg.content
                                ),
                            )
                        ],
                    )
                    yield f"data: {content_chunk.model_dump_json(exclude_none=True)}\n\n"
                    # Botim-format token event (parity with agent.py L396)
                    yield f"event: token\ndata: {json.dumps({'token': msg.content})}\n\n"

            # Parity: same custom event handling as agent.py L398-443
            elif chunk_type == "custom":
                data = parsed_chunk["data"]
                dtype = data.get("type")
                if dtype == "template_message":
                    has_streamed_tokens = True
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

            # Parity: same updates handling as agent.py L445-506
            elif chunk_type == "updates":
                data = parsed_chunk["data"]
                if "__interrupt__" in data:
                    interrupted = True
                    yield f"event: interrupt\ndata: {json.dumps(data['__interrupt__'][0].value)}\n\n"
                elif meta.get("is_admin"):
                    now = time.perf_counter()
                    duration_ms = round((now - last_node_end) * 1000)
                    last_node_end = now
                    for node_name, node_data in data.items():
                        renamed = _display_name(node_name)
                        executed_nodes.append({"ns": ns, "node": renamed})
                        clean_ns = ns[0].split(":")[0] if ns else ""
                        display_node = f"{clean_ns}:{renamed}" if clean_ns else renamed
                        node_end_data: dict = {
                            "node": display_node,
                            "duration_ms": duration_ms,
                        }

                        output = node_outputs.pop(node_name, None)
                        if output is not None:
                            node_end_data["output"] = output

                        if node_name in ("agent_node",) and isinstance(node_data, dict):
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

        # Parity: always emit graph (same as agent.py L508-509, no is_admin gate)
        mermaid_str = generate_mermaid_from_graph(executed_nodes)
        yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid_str})}\n\n"

        # Parity: emit event: done with full response payload (same as agent.py L511-527)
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
                    "user_id": meta["user_id"],
                    "blocked": guardrail.get("result") == "blocked",
                }
            )
            yield f"event: done\ndata: {_done_payload}\n\n"

            # Fallback: if native streaming yielded no tokens, emit the full response
            if not has_streamed_tokens:
                if (
                    messages
                    and getattr(messages[-1], "type", "") == "ai"
                    and messages[-1].content
                ):
                    fallback_chunk = ChatCompletionChunk(
                        id=completion_id,
                        created=created,
                        model=_MODEL_NAME,
                        choices=[
                            ChatCompletionChunkChoice(
                                delta=ChatCompletionChunkChoiceDelta(
                                    content=messages[-1].content
                                ),
                            )
                        ],
                    )
                    yield f"data: {fallback_chunk.model_dump_json(exclude_none=True)}\n\n"
                    yield f"event: token\ndata: {json.dumps({'token': messages[-1].content})}\n\n"

    except Exception as e:
        logger.error(
            "Error in OpenAI streaming for %s: %s", completion_id, e, exc_info=True
        )
        # Parity: emit error event (same as agent.py L529-533)
        yield f"event: error\ndata: {json.dumps({'error': str(e), 'user_id': meta['user_id']})}\n\n"

    # Final OpenAI-format chunk with finish_reason
    stop_chunk = ChatCompletionChunk(
        id=completion_id,
        created=created,
        model=_MODEL_NAME,
        choices=[
            ChatCompletionChunkChoice(
                delta=ChatCompletionChunkChoiceDelta(),
                finish_reason="stop",
            )
        ],
    )
    yield f"data: {stop_chunk.model_dump_json()}\n\n"
    yield "data: [DONE]\n\n"
