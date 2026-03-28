import logging
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from langchain_core.messages import HumanMessage

from ..agents.graph import create_graph
from ..memory.checkpointer import get_async_checkpointer
from ..tracing.langfuse_setup import get_langfuse_handler
from ..skills.registry import registry

router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger(__name__)

class InvokeRequest(BaseModel):
    user_input: str
    user_id: str
    ticket_id: str

@router.on_event("startup")
async def startup_event():
    """Hooks into FastAPIs startup to perform initial discovery of local SKILL.md specs."""
    logger.info("Initializing Agent registry: scanning skills dictionary...")
    registry.scan_skills()

@router.post("/chat")
async def chat_endpoint(request: InvokeRequest):
    """
    Endpoint mapping strictly to the orchestration spec for the textual chat interface.
    Accepts user_id, ticket_id and user_input, returning a Langgraph State Response.
    """
    thread_id = f"{request.user_id}::{request.ticket_id}"
    
    # Base input state mapped against AgentState signature
    input_state = {
        "messages": [HumanMessage(content=request.user_input)],
        "metadata": {
            "thread_id": thread_id,
            "user_id": request.user_id,
            "ticket_id": request.ticket_id,
            "channel": "API"
        }
    }
    
    # Setup Langfuse tracking for observability
    langfuse_handler = get_langfuse_handler(
        user_id=request.user_id,
        session_id=request.user_id,
        tags=["chat", f"ticket_{request.ticket_id}"]
    )
    
    config = {
        "configurable": {"thread_id": thread_id},
        "callbacks": [langfuse_handler],
        "metadata": {
            "langfuse_session_id": request.user_id,
            "langfuse_tags": ["chat", request.ticket_id]
        }
    }
    
    try:
        # Load async connection pool from Postgres config
        async with get_async_checkpointer() as checkpointer:
            workflow = create_graph()
            agent_graph = workflow.compile(checkpointer=checkpointer)
            
            output_state = await agent_graph.ainvoke(input_state, config=config)
            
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
