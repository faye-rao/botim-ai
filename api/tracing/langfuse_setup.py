import os
import logging
from typing import Optional, List

logger = logging.getLogger(__name__)

_langfuse_available = bool(
    os.getenv("LANGFUSE_SECRET_KEY") and os.getenv("LANGFUSE_PUBLIC_KEY")
)

if not _langfuse_available:
    logger.info("Langfuse keys not set — tracing disabled (dev mode)")


class _NoOpHandler:
    """Stub that satisfies the CallbackHandler interface without sending data."""

    class _NoOpClient:
        def flush(self):
            pass

    _langfuse_client = _NoOpClient()

    def __getattr__(self, _):
        return lambda *a, **kw: None


def get_langfuse_handler(
    user_id: str,
    session_id: str,
    tags: Optional[List[str]] = None,
):
    """
    Returns a Langfuse CallbackHandler for LangChain/LangGraph tracing.
    Returns a no-op stub when Langfuse keys are not configured.
    """
    if not _langfuse_available:
        return _NoOpHandler()

    from langfuse.langchain import CallbackHandler
    return CallbackHandler()
