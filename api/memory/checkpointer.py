from __future__ import annotations

import logging
import os

logger = logging.getLogger(__name__)

DB_URI = os.getenv("POSTGRES_URI")

_pool = None
_checkpointer = None


async def init_checkpointer() -> None:
    """
    Opens the connection pool and sets up the checkpointer.
    Falls back to in-memory checkpointer when POSTGRES_URI is not set.
    """
    global _pool, _checkpointer
    if _checkpointer is not None:
        return

    if not DB_URI:
        from langgraph.checkpoint.memory import InMemorySaver

        _checkpointer = InMemorySaver()
        logger.info("POSTGRES_URI not set — using in-memory checkpointer (dev mode)")
        return

    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg_pool import AsyncConnectionPool

    _pool = AsyncConnectionPool(
        conninfo=DB_URI,
        max_size=20,
        kwargs={"autocommit": True},
        check=AsyncConnectionPool.check_connection,
        open=False,
    )
    await _pool.open()
    _checkpointer = AsyncPostgresSaver(_pool)
    await _checkpointer.setup()
    logger.info("PostgreSQL checkpointer initialized")


async def close_checkpointer() -> None:
    """Closes the connection pool (no-op for in-memory)."""
    global _pool, _checkpointer
    if _checkpointer and hasattr(_checkpointer, "aclose"):
        await _checkpointer.aclose()
    if _pool:
        await _pool.close()
    _pool = None
    _checkpointer = None


def get_checkpointer():
    if _checkpointer is None:
        raise RuntimeError("Checkpointer not initialized")
    return _checkpointer
