import logging
from fastapi import APIRouter, HTTPException, FastAPI
from pydantic import BaseModel
from langchain_core.messages import HumanMessage
from contextlib import asynccontextmanager

from ..agents.graph import create_graph
from ..memory.checkpointer import get_async_checkpointer
from ..tracing.langfuse_setup import get_langfuse_handler
from ..skills.registry import registry

import json
from typing import AsyncGenerator
from fastapi.responses import StreamingResponse

router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Scans local SKILL.md files on startup."""
    logger.info("Scanning skills directory...")
    registry.scan_skills()
    yield
    
    
class InvokeRequest(BaseModel):
    user_input: str
    user_id: str
    ticket_id: str
    is_admin: bool = False

@router.post("/chat")
async def chat_endpoint(request: InvokeRequest):
    """
    Endpoint mapping strictly to the orchestration spec for the textual chat interface.
    Accepts user_id, ticket_id and user_input, returning a Langgraph State Response synchronously.
    """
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
        async with get_async_checkpointer() as checkpointer:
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
    """
    SSE streaming endpoint for chat requests mapping to Text Channel Service design.
    Yields status updates, live node events, and the final response as asynchronous events.
    Admin: full node trace + token stream + done. User: token stream + done.
    """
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
            async with get_async_checkpointer() as checkpointer:
                workflow = create_graph()
                agent_graph = workflow.compile(checkpointer=checkpointer)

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

                        # for token by token stream
                        elif kind == "on_chat_model_stream":
                            chunk = event["data"].get("chunk")
                            if chunk and hasattr(chunk, "content") and chunk.content:
                                yield f"event: token\ndata: {json.dumps({'token': chunk.content})}\n\n"

                        elif kind == "on_chain_error":
                            yield f"event: node_error\ndata: {json.dumps({'node': name, 'error': str(event['data'].get('error', ''))})}\n\n"

                else:
                    # User: only token stream + done (no node trace)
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