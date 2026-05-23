from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta, timezone
import logging
import os
import uuid

from fastapi import APIRouter, HTTPException, Query
import httpx
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from pydantic import BaseModel

from ..memory.checkpointer import get_checkpointer

_TITLE_MAX_LEN = 60
_THREAD_PARTS_TWO = 2
_THREAD_PARTS_THREE = 3

router = APIRouter(prefix="/sessions", tags=["history"])
logger = logging.getLogger(__name__)


# ── Response models ────────────────────────────────────────────────────────────


class SessionSummary(BaseModel):
    session_id: str
    title: str
    created_at: str
    message_count: int = 0
    last_domain: str | None = None


class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]


class MessageDetail(BaseModel):
    type: str  # "user" | "agent" | "system" | "tool"
    content: str
    timestamp: str
    domain: str | None = None
    intent: str | None = None


class SessionDetailResponse(BaseModel):
    session_id: str
    message_count: int = 0
    last_domain: str | None = None
    messages: list[MessageDetail]


class SessionStatusItem(BaseModel):
    session_id: str
    status: str  # "active" | "passive"
    last_activity: str | None = None


class SessionStatusResponse(BaseModel):
    checked_at: str
    total: int
    active_count: int
    passive_count: int
    sessions: list[SessionStatusItem]


# ── Helpers ────────────────────────────────────────────────────────────────────

ROLE_MAP = {
    "human": "user",
    "ai": "agent",
    "system": "system",
    "tool": "tool",
}


_serde = JsonPlusSerializer()


def _msg_type(msg) -> str:
    return ROLE_MAP.get(getattr(msg, "type", "unknown"), "unknown")


def _format_ts(ts) -> str:
    if ts is None:
        return datetime.now(timezone.utc).isoformat()
    if isinstance(ts, datetime):
        return ts.isoformat()
    try:
        u = uuid.UUID(str(ts))
        if u.version == 1:
            unix_ts = (u.time - 0x01B21DD213814000) / 1e7
            return datetime.fromtimestamp(unix_ts, tz=timezone.utc).isoformat()
    except (ValueError, AttributeError):
        pass
    return str(ts)


def _derive_title(messages: list) -> str:
    """Uses the first human message as the session title (LangChain message objects)."""
    for msg in messages:
        if getattr(msg, "type", "") == "human" and msg.content:
            title = msg.content.strip().replace("\n", " ")
            return (
                title[:_TITLE_MAX_LEN] + "..." if len(title) > _TITLE_MAX_LEN else title
            )
    return "Chat session"


def _derive_title_from_json(messages: list[dict]) -> str:
    """Uses the first human message as the session title (raw JSONB dicts from PostgreSQL)."""
    for msg in messages:
        if isinstance(msg, dict) and msg.get("type") == "human":
            content = msg.get("content", "")
            if isinstance(content, str) and content.strip():
                title = content.strip().replace("\n", " ")
                return (
                    title[:_TITLE_MAX_LEN] + "..."
                    if len(title) > _TITLE_MAX_LEN
                    else title
                )
    return "Chat session"


def _is_valid_thread(thread_id: str, user_id: str) -> bool:
    """Validates thread_id belongs to user. Supports both formats:
    - 2-part: user_id::ticket_id        (from /chat)
    - 3-part: user_id::ticket_id::session_id  (from /chat/stream)
    """
    if not thread_id.startswith(f"{user_id}::"):
        return False
    parts = thread_id.split("::")
    if len(parts) == _THREAD_PARTS_TWO:
        return True
    if len(parts) == _THREAD_PARTS_THREE:
        return parts[2] not in ("", "None")
    return False


LANGFUSE_BASE_URL = os.getenv("LANGFUSE_BASE_URL") or "http://localhost:3000"
LANGFUSE_PUBLIC_KEY = os.getenv("LANGFUSE_PUBLIC_KEY", "")
LANGFUSE_SECRET_KEY = os.getenv("LANGFUSE_SECRET_KEY", "")
SESSION_TIMEOUT_MINUTES = 30


def _get_langfuse_auth() -> str:
    credentials = f"{LANGFUSE_PUBLIC_KEY}:{LANGFUSE_SECRET_KEY}"
    return "Basic " + base64.b64encode(credentials.encode()).decode()


async def _fetch_last_sessions(limit: int = 20) -> list[str]:
    async with httpx.AsyncClient() as client:
        response = await client.get(
            f"{LANGFUSE_BASE_URL}/api/public/sessions",
            params={"limit": limit, "orderBy": "createdAt", "order": "DESC"},
            headers={"Authorization": _get_langfuse_auth()},
            timeout=10.0,
        )
        return [s["id"] for s in response.json().get("data", [])]


async def _get_last_activity(session_id: str) -> datetime | None:
    async with httpx.AsyncClient() as client:
        response = await client.get(
            f"{LANGFUSE_BASE_URL}/api/public/traces",
            params={
                "sessionId": session_id,
                "limit": 1,
                "order": "DESC",
            },
            headers={"Authorization": _get_langfuse_auth()},
            timeout=5.0,
        )
        traces = response.json().get("data", [])
        if not traces:
            return None
        ts = traces[0]["timestamp"].replace("Z", "+00:00")
        return datetime.fromisoformat(ts)


def _derive_last_domain(messages: list) -> str | None:
    """Return the domain of the last message"""
    for msg in reversed(messages):
        if getattr(msg, "type", "") == "ai":
            domain = getattr(msg, "response_metadata", {}).get("domain")
            if domain:
                return domain
    return None


def _derive_last_domain_from_json(messages: list[dict]) -> str | None:
    for msg in reversed(messages):
        if isinstance(msg, dict) and msg.get("type") == "ai":
            domain = msg.get("response_metadata", {}).get("domain")
            if domain:
                return domain
    return None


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
        messages = checkpoint_tuple.checkpoint.get("channel_values", {}).get(
            "messages", []
        )
        sessions.append(
            SessionSummary(
                session_id=thread_id,
                title=_derive_title(messages),
                created_at=_format_ts(getattr(checkpoint_tuple, "created_at", None)),
            )
        )
    sessions.sort(key=lambda s: s.created_at, reverse=True)
    return SessionListResponse(sessions=sessions)


# ── Endpoints ──────────────────────────────────────────────────────────────────


@router.get("/list", response_model=SessionListResponse)
async def list_sessions(user_id: str):
    """
    Returns the latest checkpoint per session for the given user.
    Thread ID format: user_id::ticket_id::session_id
    Uses raw SQL with DISTINCT ON for efficiency on PostgreSQL.
    Falls back to alist() in dev/memory mode.
    """
    try:
        checkpointer = get_checkpointer()

        try:
            from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

            is_postgres = isinstance(checkpointer, AsyncPostgresSaver)
        except ImportError:
            is_postgres = False

        if not is_postgres:
            return await _list_sessions_memory(user_id, checkpointer)

        safe_uid = user_id.replace("%", "\\%").replace("_", "\\_")
        prefix = f"{safe_uid}::%"
        query = """
            SELECT DISTINCT ON (c.thread_id)
                c.thread_id,
                c.checkpoint_id,
                c.checkpoint -> 'ts' AS ts,
                c.checkpoint -> 'channel_values' -> 'current_domain' AS current_domain,
                (
                    SELECT cb.blob
                    FROM checkpoint_blobs cb
                    WHERE cb.thread_id = c.thread_id
                    AND cb.checkpoint_ns = c.checkpoint_ns
                    AND cb.channel = 'messages'
                    ORDER BY cb.version DESC
                    LIMIT 1
                ) AS messages_blob
            FROM checkpoints c
            WHERE c.thread_id LIKE %s
            ORDER BY c.thread_id, c.checkpoint_id DESC
        """

        async with checkpointer.conn.connection() as conn, conn.cursor() as cur:
            await cur.execute(query, (prefix,))
            raw_rows = await cur.fetchall()
            col_names = [desc.name for desc in cur.description]
            rows = [dict(zip(col_names, row)) for row in raw_rows]

        sessions: list[SessionSummary] = []
        for row in rows:
            thread_id = row["thread_id"]
            if not _is_valid_thread(thread_id, user_id):
                continue

            created_at = row.get("ts") or row["checkpoint_id"]
            if isinstance(created_at, str):
                created_at = created_at.strip('"')

            domain = row.get("current_domain")
            if isinstance(domain, str):
                domain = domain.strip('"') or None

            # deserialize
            messages = []
            messages_blob = row.get("messages_blob")
            if messages_blob:
                try:
                    result = _serde.loads_typed(("msgpack", messages_blob))
                    deserialized = result[-1] if isinstance(result, tuple) else result
                    messages = (
                        deserialized
                        if isinstance(deserialized, list)
                        else [deserialized]
                    )
                except Exception as e:
                    logger.warning(
                        f"Failed to deserialize messages for {thread_id}: {e}"
                    )

            sessions.append(
                SessionSummary(
                    session_id=thread_id,
                    title=_derive_title(messages),
                    created_at=created_at,
                    message_count=len(messages),
                    last_domain=domain,
                )
            )

        sessions.sort(key=lambda s: s.created_at, reverse=True)
        return SessionListResponse(sessions=sessions)

    except Exception as e:
        logger.error(f"Error listing sessions for user {user_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to list sessions") from e


@router.get("/detail", response_model=SessionDetailResponse)
async def get_session_detail(session_id: str, user_id: str = Query(...)):
    """
    Returns the full message history for a specific session.
    session_id is the full thread_id (2-part or 3-part format).
    Requires user_id query param for authorization.
    """
    if not session_id.startswith(f"{user_id}::"):
        raise HTTPException(status_code=403, detail="Access denied")
    try:
        checkpointer = get_checkpointer()
        config = {"configurable": {"thread_id": session_id}}

        checkpoint_tuple = await checkpointer.aget_tuple(config)
    except Exception as e:
        logger.error(f"Error fetching session {session_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=500, detail="Failed to fetch session detail"
        ) from e

    if not checkpoint_tuple:
        raise HTTPException(status_code=404, detail="Session not found")

    try:
        channel_values = checkpoint_tuple.checkpoint.get("channel_values", {})
        raw_messages = channel_values.get("messages", [])
        checkpoint_ts = _format_ts(getattr(checkpoint_tuple, "created_at", None))

        last_domain = channel_values.get("current_domain") or None
        current_intent = channel_values.get("intent") or None

        for msg in raw_messages:
            print(f"type={getattr(msg, 'type', '?')} id={getattr(msg, 'id', '?')}")

        messages = []
        for msg in raw_messages:
            msg_type = _msg_type(msg)
            content = msg.content
            if isinstance(content, list):
                content = " ".join(
                    [
                        c.get("text", "") if isinstance(c, dict) else str(c)
                        for c in content
                    ]
                )
            messages.append(
                MessageDetail(
                    type=msg_type,
                    content=content,
                    timestamp=_format_ts(
                        getattr(msg, "created_at", None)
                        or getattr(msg, "timestamp", None)
                        or checkpoint_ts
                    ),
                    domain=last_domain,
                    intent=current_intent,
                )
            )

        return SessionDetailResponse(
            session_id=session_id,
            message_count=len(messages),
            last_domain=last_domain,
            messages=messages,
        )

    except Exception as e:
        logger.error(f"Error fetching session {session_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=500, detail="Failed to fetch session detail"
        ) from e


@router.get("/status", response_model=SessionStatusResponse)
async def get_session_status():
    """
    Returns active/passive status for last 20 sessions.
    A session is active if its last trace was within 30 minutes.
    """
    session_ids = await _fetch_last_sessions(limit=20)
    now = datetime.now(timezone.utc)
    threshold = timedelta(minutes=SESSION_TIMEOUT_MINUTES)

    tasks = {sid: asyncio.create_task(_get_last_activity(sid)) for sid in session_ids}

    sessions = []
    for sid, task in tasks.items():
        last_activity = await task
        if last_activity is None:
            status = "passive"
        elif (now - last_activity) < threshold:
            status = "active"
        else:
            status = "passive"

        sessions.append(
            SessionStatusItem(
                session_id=sid,
                status=status,
                last_activity=last_activity.isoformat() if last_activity else None,
            )
        )

    active_count = sum(1 for s in sessions if s.status == "active")

    return SessionStatusResponse(
        checked_at=now.isoformat(),
        total=len(sessions),
        active_count=active_count,
        passive_count=len(sessions) - active_count,
        sessions=sessions,
    )
