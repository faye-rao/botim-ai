import logging
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from ..memory.checkpointer import get_checkpointer

router = APIRouter(prefix="/sessions", tags=["history"])
logger = logging.getLogger(__name__)


# ── Response models ────────────────────────────────────────────────────────────

class SessionSummary(BaseModel):
    session_id: str
    title: str
    created_at: str


class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]


class MessageDetail(BaseModel):
    type: str       # "user" | "agent" | "system" | "tool"
    content: str
    timestamp: str


class SessionDetailResponse(BaseModel):
    session_id: str
    messages: list[MessageDetail]


# ── Helpers ────────────────────────────────────────────────────────────────────

ROLE_MAP = {
    "human": "user",
    "ai": "agent",
    "system": "system",
    "tool": "tool",
}


def _msg_type(msg) -> str:
    return ROLE_MAP.get(getattr(msg, "type", "unknown"), "unknown")


def _format_ts(ts) -> str:
    """Converts a checkpoint timestamp to an ISO-8601 string."""
    if ts is None:
        return datetime.now(timezone.utc).isoformat()
    if isinstance(ts, datetime):
        return ts.isoformat()
    return str(ts)


def _derive_title(messages: list) -> str:
    """Uses the first human message as the session title (LangChain message objects)."""
    for msg in messages:
        if getattr(msg, "type", "") == "human" and msg.content:
            title = msg.content.strip().replace("\n", " ")
            return title[:60] + "..." if len(title) > 60 else title
    return "Chat session"


def _derive_title_from_json(messages: list[dict]) -> str:
    """Uses the first human message as the session title (raw JSONB dicts from PostgreSQL)."""
    for msg in messages:
        if isinstance(msg, dict) and msg.get("type") == "human":
            content = msg.get("content", "")
            if isinstance(content, str) and content.strip():
                title = content.strip().replace("\n", " ")
                return title[:60] + "..." if len(title) > 60 else title
    return "Chat session"


def _is_valid_thread(thread_id: str, user_id: str) -> bool:
    """Validates thread_id belongs to user. Supports both formats:
    - 2-part: user_id::ticket_id        (from /chat)
    - 3-part: user_id::ticket_id::session_id  (from /chat/stream)
    """
    if not thread_id.startswith(f"{user_id}::"):
        return False
    parts = thread_id.split("::")
    if len(parts) == 2:
        return True
    if len(parts) == 3:
        return parts[2] not in ("", "None")
    return False


# ── Dev/memory fallback ────────────────────────────────────────────────────────

async def _list_sessions_memory(user_id: str, checkpointer) -> "SessionListResponse":
    """Fallback for dev/memory mode — uses alist() instead of raw SQL."""
    sessions: list[SessionSummary] = []
    seen_threads: set[str] = set()
    async for checkpoint_tuple in checkpointer.alist({}):
        thread_id: str = checkpoint_tuple.config["configurable"].get("thread_id", "")
        if not _is_valid_thread(thread_id, user_id):
            continue
        if thread_id in seen_threads:
            continue
        seen_threads.add(thread_id)
        messages = checkpoint_tuple.checkpoint.get("channel_values", {}).get("messages", [])
        sessions.append(SessionSummary(
            session_id=thread_id,
            title=_derive_title(messages),
            created_at=_format_ts(getattr(checkpoint_tuple, "created_at", None)),
        ))
    sessions.sort(key=lambda s: s.created_at, reverse=True)
    return SessionListResponse(sessions=sessions)


# ── Endpoints ──────────────────────────────────────────────────────────────────

@router.get("", response_model=SessionListResponse)
async def list_sessions(user_id: str):
    """
    Returns the latest checkpoint per session for the given user.
    Thread ID format: user_id::ticket_id::session_id
    Uses raw SQL with DISTINCT ON for efficiency on PostgreSQL.
    Falls back to alist() in dev/memory mode.
    """
    try:
        checkpointer = get_checkpointer()

        # Use isinstance for reliable checkpointer detection
        try:
            from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
            is_postgres = isinstance(checkpointer, AsyncPostgresSaver)
        except ImportError:
            is_postgres = False

        if not is_postgres:
            return await _list_sessions_memory(user_id, checkpointer)

        # Escape LIKE special characters in user_id
        safe_uid = user_id.replace("%", "\\%").replace("_", "\\_")
        prefix = f"{safe_uid}::%"
        query = """
            SELECT DISTINCT ON (thread_id)
                thread_id,
                checkpoint -> 'channel_values' -> 'messages' AS messages,
                checkpoint_id,
                metadata
            FROM checkpoints
            WHERE thread_id LIKE %s
            ORDER BY thread_id, checkpoint_id DESC
        """

        async with checkpointer.conn.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(query, (prefix,))
                raw_rows = await cur.fetchall()
                col_names = [desc.name for desc in cur.description]
                rows = [dict(zip(col_names, row)) for row in raw_rows]

        sessions: list[SessionSummary] = []
        for row in rows:
            thread_id = row["thread_id"]
            if not _is_valid_thread(thread_id, user_id):
                continue
            raw_messages = row["messages"] or []
            # Try to get timestamp from metadata, fall back to checkpoint_id
            meta = row.get("metadata") or {}
            created_at = meta.get("created_at") or meta.get("timestamp") or row["checkpoint_id"]
            sessions.append(SessionSummary(
                session_id=thread_id,
                title=_derive_title_from_json(raw_messages),
                created_at=_format_ts(created_at),
            ))

        sessions.sort(key=lambda s: s.created_at, reverse=True)
        return SessionListResponse(sessions=sessions)

    except Exception as e:
        logger.error(f"Error listing sessions for user {user_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to list sessions")


@router.get("/detail", response_model=SessionDetailResponse)
async def get_session_detail(session_id: str, user_id: str = Query(...)):
    """
    Returns the full message history for a specific session.
    session_id is the full thread_id (2-part or 3-part format).
    Requires user_id query param for authorization.
    """
    # Authorization: verify the session belongs to the requesting user
    if not session_id.startswith(f"{user_id}::"):
        raise HTTPException(status_code=403, detail="Access denied")
    try:
        checkpointer = get_checkpointer()
        config = {"configurable": {"thread_id": session_id}}

        # aget_tuple fetches only the latest checkpoint for this thread — O(1)
        checkpoint_tuple = await checkpointer.aget_tuple(config)

        if not checkpoint_tuple:
            raise HTTPException(status_code=404, detail="Session not found")

        channel_values = checkpoint_tuple.checkpoint.get("channel_values", {})
        raw_messages = channel_values.get("messages", [])
        checkpoint_ts = _format_ts(getattr(checkpoint_tuple, "created_at", None))

        messages = [
            MessageDetail(
                type=_msg_type(msg),
                content=msg.content,
                timestamp=_format_ts(
                    getattr(msg, "created_at", None) or
                    getattr(msg, "timestamp", None) or
                    checkpoint_ts
                ),
            )
            for msg in raw_messages
        ]

        return SessionDetailResponse(session_id=session_id, messages=messages)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching session {session_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to fetch session detail")