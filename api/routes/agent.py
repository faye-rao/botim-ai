import logging
import json
from typing import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import APIRouter, HTTPException, FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from langchain_core.messages import HumanMessage

from ..agents.graph import *
from ..memory.checkpointer import init_checkpointer, close_checkpointer, get_checkpointer
from ..tracing.langfuse_setup import get_langfuse_handler
from ..skills.registry import registry

router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting up...")
    await init_checkpointer()
    registry.scan_skills()

    yield
    logger.info("Shutting down...")
    await close_checkpointer()


class InvokeRequest(BaseModel):
    user_input: str
    user_id: str
    ticket_id: str
    is_admin: bool = False


@router.post("/chat")
async def chat_endpoint(request: InvokeRequest):
    thread_id = f"{request.user_id}::{request.ticket_id}"

    input_state = {
        "messages": [HumanMessage(content=request.user_input)],
        "metadata": {
            "thread_id": thread_id,
            "user_id": request.user_id,
            "ticket_id": request.ticket_id,
            "channel": "API",
            "is_admin": request.is_admin,
        }
    }

    langfuse_handler = get_langfuse_handler(
        user_id=request.user_id,
        session_id=request.user_id,
        tags=["chat", request.ticket_id]
    )

    config = {
        "configurable": {"thread_id": thread_id},
        "callbacks": [langfuse_handler],
        "metadata": {
            "langfuse_user_id": request.user_id,
            "langfuse_session_id": request.user_id,
            "langfuse_tags": ["chat", request.ticket_id]
        }
    }

    try:
        checkpointer = get_checkpointer()
        workflow = create_graph()
        agent_graph = workflow.compile(checkpointer=checkpointer)

        output_state = await agent_graph.ainvoke(input_state, config=config)
        langfuse_handler._langfuse_client.flush()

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
    thread_id = f"{request.user_id}::{request.ticket_id}"

    async def event_generator() -> AsyncGenerator[str, None]:
        input_state = {
            "messages": [HumanMessage(content=request.user_input)],
            "metadata": {
                "thread_id": thread_id,
                "user_id": request.user_id,
                "ticket_id": request.ticket_id,
                "channel": "API_SSE",
                "is_admin": request.is_admin,
            }
        }

        langfuse_handler = get_langfuse_handler(
            user_id=request.user_id,
            session_id=request.user_id,
            tags=["chat_stream", request.ticket_id]
        )

        config = {
            "configurable": {"thread_id": thread_id},
            "callbacks": [langfuse_handler],
            "metadata": {
                "langfuse_user_id": request.user_id,
                "langfuse_session_id": request.user_id,
                "langfuse_tags": ["chat_stream", request.ticket_id]
            }
        }

        try:
            checkpointer = get_checkpointer()
            workflow = create_graph()
            agent_graph = workflow.compile(checkpointer=checkpointer)
            mermaid_str = generate_mermaid_from_graph(compiled_graph=agent_graph)
            yield f"event: graph\ndata: {json.dumps({'mermaid': mermaid_str})}\n\n"

            output_state = None

            if request.is_admin:
                async for event in agent_graph.astream_events(
                    input_state, config=config, version="v2"
                ):
                    kind = event["event"]
                    name = event.get("name", "")

                    if not name:
                        continue

                    if kind == "on_chain_start":
                        yield f"event: node_start\ndata: {json.dumps({'node': name})}\n\n"
                    elif kind == "on_chain_end":
                        yield f"event: node_end\ndata: {json.dumps({'node': name})}\n\n"
                        output_state = event["data"].get("output")
                    elif kind == "on_chat_model_stream":
                        chunk = event["data"].get("chunk")
                        if chunk and hasattr(chunk, "content") and chunk.content:
                            yield f"event: token\ndata: {json.dumps({'token': chunk.content})}\n\n"
                    elif kind == "on_chain_error":
                        yield f"event: node_error\ndata: {json.dumps({'node': name, 'error': str(event['data'].get('error', ''))})}\n\n"

            else:
                async for event in agent_graph.astream_events(
                    input_state, config=config, version="v2"
                ):
                    kind = event["event"]
                    if kind == "on_chat_model_stream":
                        chunk = event["data"].get("chunk")
                        if chunk and hasattr(chunk, "content") and chunk.content:
                            yield f"event: token\ndata: {json.dumps({'token': chunk.content})}\n\n"
                    elif kind == "on_chain_end":
                        output_state = event["data"].get("output")

            langfuse_handler._langfuse_client.flush()

            if output_state:
                messages = output_state.get("messages", [])
                response_text = messages[-1].content if messages else "No response generated."
                guardrail = output_state.get("guardrail_result", {})
                done_data = {
                    "response": response_text,
                    "domain": output_state.get("current_domain", "general"),
                    "user_id": request.user_id,
                    "blocked": guardrail.get("result") == "blocked"
                }
                yield f"event: done\ndata: {json.dumps(done_data)}\n\n"

        except Exception as e:
            logger.error(f"Error invoking agent graph stream for thread {thread_id}: {e}", exc_info=True)
            err_data = {"error": str(e), "user_id": request.user_id}
            yield f"event: error\ndata: {json.dumps(err_data)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")