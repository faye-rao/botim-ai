import os
from typing import Optional, List
from langfuse.langchain import CallbackHandler


def get_langfuse_handler(
    user_id: str,
    session_id: str,
    tags: Optional[List[str]] = None,
) -> CallbackHandler:
    """
    Creates a Langfuse CallbackHandler for LangChain/LangGraph tracing.

    In v3, trace attributes (user_id, session_id, tags) are set via
    LangChain config metadata — not via constructor args.

    Usage:
        handler = get_langfuse_handler(user_id="u1", session_id="s1", tags=["chat"])

        config = {
            "callbacks": [handler],
            "metadata": {
                "langfuse_user_id": user_id,
                "langfuse_session_id": session_id,
                "langfuse_tags": tags,
            }
        }
        result = await chain.ainvoke(input, config=config)
    """
    handler = CallbackHandler()
    return handler