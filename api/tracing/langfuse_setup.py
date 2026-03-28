import os
from typing import Optional, List
from langfuse.callback import CallbackHandler

def get_langfuse_handler(user_id: str, session_id: str, tags: Optional[List[str]] = None) -> CallbackHandler:
    """
    Creates a Langfuse CallbackHandler initialized with dynamic tracking context.
    Reads global configuration (LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_HOST) from environment.
    """
    handler = CallbackHandler(
        user_id=user_id,
        session_id=session_id,
        tags=tags or []
    )
    return handler
