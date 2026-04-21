import asyncio
import logging
import json
import time
from typing import AsyncGenerator, Optional
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from langchain_core.messages import HumanMessage, AIMessageChunk
from langgraph.types import Command

from ..agents.graph import *
from ..agents.guardrails_adapter import check_user_message, get_blocked_response
from ..memory.checkpointer import init_checkpointer, close_checkpointer, get_checkpointer
from ..tracing.langfuse_setup import get_langfuse_handler
from ..skills.registry import registry
from ..skills.token_manager import token_manager

router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting up...")
    await init_checkpointer()
    registry.scan_skills()
    await token_manager.start()

    yield
    logger.info("Shutting down...")
    await token_manager.stop()
    await close_checkpointer()


class InvokeRequest(BaseModel):
    user_input: str
    user_id: str
    ticket_id: str
    session_id: Optional[str] = None
    is_admin: bool = False
    input_channel: str = "text"


@router.post("/chat")
async def chat_endpoint(request: InvokeRequest):
    thread_id = f"{request.user_id}::{request.ticket_id}::{request.session_id}"

    # ── API-boundary guardrail: catches ALL messages including resumes ─────
    guard = await check_user_message(request.user_input)
    if guard["result"] == "blocked":
        return {
            "response": get_blocked_response(guard.get("category", "unknown")),
            "domain": None,
            "guardrail": guard,
            "thread_id": thread_id,
        }

    input_state = {
        "messages": [HumanMessage(
            content=request.user_input,
            additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()}
        )],
        "metadata": {
            "thread_id": thread_id,
            "user_id": request.user_id,
            "ticket_id": request.ticket_id,
            "channel": "API",
            "is_admin": request.is_admin,
            "input_channel": request.input_channel,
        }
    }

    langfuse_handler = get_langfuse_handler(
        user_id=request.user_id,
        session_id=request.user_id,
        tags=["chat", request.ticket_id]
    )

    config = {
        "configurable": {"thread_id": thread_id},
        "metadata": {
            "langfuse_user_id": request.user_id,
            "langfuse_session_id": request.user_id,
            "langfuse_tags": ["chat", request.ticket_id]
        }
    }
    if langfuse_handler:
        config["callbacks"] = [langfuse_handler]

    try:
        checkpointer = get_checkpointer()
        workflow = create_graph()
        agent_graph = workflow.compile(checkpointer=checkpointer)

        # Check for pending interrupt — resume instead of starting fresh
        try:
            state_snapshot = await agent_graph.aget_state(config)
            if state_snapshot.next:
                payload = Command(resume={"messages": [HumanMessage(
                    content=request.user_input,
                    additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()}
                )]})
            else:
                payload = input_state
        except KeyError:
            payload = input_state

        output_state = await agent_graph.ainvoke(payload, config=config)
        if langfuse_handler:
            client = getattr(langfuse_handler, '_langfuse_client', None) or getattr(langfuse_handler, 'langfuse', None)
            if client and hasattr(client, 'flush'):
                asyncio.get_event_loop().run_in_executor(None, client.flush)

        messages = output_state.get("messages", [])
        response_text = messages[-1].content if messages else "No response generated."

        return {
            "response": response_text,
            "domain": output_state.get("current_domain"),
            "guardrail": output_state.get("guardrail_result"),
            "thread_id": thread_id
        }
    except Exception as e:
        logger.error(f"Error invoking agent graph for thread {thread_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Agent execution fault encountered")

@router.post("/chat/stream")
async def chat_stream_endpoint(request: InvokeRequest):
    thread_id = f"{request.user_id}::{request.ticket_id}::{request.session_id}"

    async def event_generator() -> AsyncGenerator[str, None]:
        # ── API-boundary guardrail: catches ALL messages including resumes ─
        guard_start = time.perf_counter()
        guard = await check_user_message(request.user_input)
        guard_ms = round((time.perf_counter() - guard_start) * 1000)

        if guard["result"] == "blocked":
            blocked_msg = get_blocked_response(guard.get("category", "unknown"))

            if request.is_admin:
                node_end_data = {"node": "guardrails", "duration_ms": guard_ms, "output": f"Blocked: {guard.get('category', 'unknown')}"}
                yield f"event: node_end\ndata: {json.dumps(node_end_data)}\n\n"

            mermaid = (
                "graph TD\n"
                "  __start__:::first\n"
                "  guardrails[guardrails]\n"
                "  __end__:::last\n"
                "  __start__ --> guardrails\n"
                "  guardrails --> __end__\n"
                "  classDef default fill:#f2f0ff,line-height:1.2\n"
                "  classDef first fill-opacity:0\n"
                "  classDef last fill:#bfb6fc"
            )
            yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid})}\n\n"
            yield f"event: token\ndata: {json.dumps({'token': blocked_msg})}\n\n"

            done_data = {
                "response": blocked_msg,
                "domain": None,
                "user_id": request.user_id,
                "blocked": True,
            }
            yield f"event: done\ndata: {json.dumps(done_data)}\n\n"
            return

        input_state = {
            "messages": [HumanMessage(
                content=request.user_input,
                additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()}
            )],
            "metadata": {
                "thread_id": thread_id,
                "user_id": request.user_id,
                "ticket_id": request.ticket_id,
                "channel": "API_SSE",
                "is_admin": request.is_admin,
                "input_channel": request.input_channel,
            }
        }

        langfuse_handler = get_langfuse_handler(
            user_id=request.user_id,
            session_id=request.user_id,
            tags=["chat_stream", request.ticket_id]
        )

        config = {
            "configurable": {"thread_id": thread_id},
            "metadata": {
                "langfuse_user_id": request.user_id,
                "langfuse_session_id": request.user_id,
                "langfuse_tags": ["chat_stream", request.ticket_id]
            }
        }
        if langfuse_handler:
            config["callbacks"] = [langfuse_handler]

        try:
            checkpointer = get_checkpointer()
            workflow = create_graph()
            agent_graph = workflow.compile(checkpointer=checkpointer)

            # Check for pending interrupt — resume instead of starting fresh
            try:
                state_snapshot = await agent_graph.aget_state(config)
                if state_snapshot.next:
                    payload = Command(resume={"messages": [HumanMessage(
                        content=request.user_input,
                        additional_kwargs={"timestamp": datetime.now(timezone.utc).isoformat()}
                    )]})
                else:
                    payload = input_state
            except KeyError:
                payload = input_state

            interrupted = False
            last_node_end = time.perf_counter()
            executed_nodes = []
            node_outputs = {}
            current_domain = None

            def _display_name(node_name: str) -> str:
                if current_domain and node_name == "skill_agent":
                    return f"{current_domain}_agent"
                return node_name

            async for chunk in agent_graph.astream(
                payload,
                config=config,
                stream_mode=["updates", "messages", "custom", "tasks"],
                subgraphs=True,
            ):
                ns = ()
                if isinstance(chunk, tuple) and len(chunk) == 3:
                    ns, chunk_type, data = chunk
                    chunk = {"type": chunk_type, "data": data}
                elif isinstance(chunk, tuple) and len(chunk) == 2:
                    ns, chunk = chunk

                chunk_type = chunk["type"]

                if chunk_type == "messages":
                    msg, metadata = chunk["data"]
                    if isinstance(msg, AIMessageChunk) and msg.content:
                        tags = metadata.get("tags", [])
                        if "internal" not in tags:
                            yield f"event: token\ndata: {json.dumps({'token': msg.content})}\n\n"

                elif chunk_type == "custom":
                    data = chunk["data"]
                    if data.get("type") == "template_message":
                        yield f"event: token\ndata: {json.dumps({'token': data['content']})}\n\n"

                    elif data.get("type") == "domain":
                        current_domain = data["content"]
                        yield f"event: domain\ndata: {json.dumps({'domain': current_domain})}\n\n"

                    elif data.get("type") == "ticket_info":
                        block = {"type": "card", "card_type": "ticket", "data": data["ticket_data"]}
                        yield f"event: block\ndata: {json.dumps(block)}\n\n"

                    elif data.get("type") == "transfer_card":
                        block = {"type": "card", "card_type": "order", "data": data["card_data"]}
                        yield f"event: block\ndata: {json.dumps(block)}\n\n"

                    elif data.get("type") == "satisfaction":
                        block = {"type": "card", "card_type": "satisfaction", "data": {}}
                        yield f"event: block\ndata: {json.dumps(block)}\n\n"

                    elif data.get("type") == "jumplink":
                        block = {
                            "type": "card",
                            "card_type": "jumplink",
                            "jumplink": {"url": data["url"], "linktype": data["linktype"]},
                            "title": "Please note that by clicking this button, you'll be directed away from the chatbot screen to a relevant botim page that can help you submit additional Information"
                        }
                        yield f"event: block\ndata: {json.dumps(block)}\n\n"

                    elif data.get("type") == "node_output":
                        node_outputs[data["node"]] = data["content"]

                elif chunk_type == "updates":
                    data = chunk["data"]
                    if "__interrupt__" in data:
                        interrupt_info = data["__interrupt__"][0].value
                        interrupted = True
                        yield f"event: interrupt\ndata: {json.dumps(interrupt_info)}\n\n"
                    elif request.is_admin:
                        now = time.perf_counter()
                        duration_ms = round((now - last_node_end) * 1000)
                        last_node_end = now
                        for node_name, node_data in data.items():
                            renamed = _display_name(node_name)
                            executed_nodes.append({"ns": ns, "node": renamed})
                            clean_ns = ns[0].split(":")[0] if ns else ""
                            display_node = f"{clean_ns}:{renamed}" if clean_ns else renamed
                            node_end_data = {'node': display_node, 'duration_ms': duration_ms}
                            output = node_outputs.pop(node_name, None)
                            if output is not None:
                                node_end_data['output'] = output

                            # ── Tool calls (agent_node → LLM decided to call a tool) ──
                            if node_name in ("agent_node", "agent") and isinstance(node_data, dict):
                                messages = node_data.get("messages", [])
                                tool_calls = []
                                for msg in messages:
                                    for tc in getattr(msg, "tool_calls", []):
                                        tool_calls.append({
                                            "tool": tc.get("name"),
                                            "args": tc.get("args", {})
                                        })
                                if tool_calls:
                                    node_end_data["tool_calls"] = tool_calls
                                    # ── tool_call'ları executed_nodes'a ayrı node olarak ekle ──
                                    for tc in tool_calls:
                                        executed_nodes.append({
                                            "ns": ns,
                                            "node": tc["tool"],
                                            "type": "tool_call"
                                        })

                            # ── Tool results (tools node → tool execution output) ──────
                            elif node_name == "tools" and isinstance(node_data, dict):
                                messages = node_data.get("messages", [])
                                tools_info = []
                                for msg in messages:
                                    if hasattr(msg, "name") and hasattr(msg, "tool_call_id"):
                                        content = msg.content
                                        if not isinstance(content, str):
                                            try:
                                                content = json.dumps(content)
                                            except Exception:
                                                content = str(content)
                                        tools_info.append({
                                            "tool": msg.name,
                                            "result": content
                                        })
                                if tools_info:
                                    node_end_data["tools"] = tools_info

                            yield f"event: node_end\ndata: {json.dumps(node_end_data)}\n\n"

            if langfuse_handler:
                client = getattr(langfuse_handler, '_langfuse_client', None) or getattr(langfuse_handler, 'langfuse', None)
                if client and hasattr(client, 'flush'):
                    asyncio.get_event_loop().run_in_executor(None, client.flush)

            mermaid_str = generate_mermaid_from_graph(executed_nodes)
            yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid_str})}\n\n"

            if not interrupted:
                final_state = await agent_graph.aget_state(config)
                values = final_state.values or {}
                messages = values.get("messages", [])
                response_text = messages[-1].content if messages else "No response generated."
                guardrail = values.get("guardrail_result") or {}

                done_data = {
                    "response": response_text,
                    "domain": values.get("current_domain", "general"),
                    "user_id": request.user_id,
                    "blocked": guardrail.get("result") == "blocked"
                }
                yield f"event: done\ndata: {json.dumps(done_data)}\n\n"

        except Exception as e:
            logger.error(f"Error invoking agent graph stream for thread {thread_id}: {e}", exc_info=True)
            err_data = {"error": str(e), "user_id": request.user_id}
            yield f"event: error\ndata: {json.dumps(err_data)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")