import os
from psycopg_pool import AsyncConnectionPool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

DB_URI = os.getenv("POSTGRES_URI")

_pool: AsyncConnectionPool | None = None
_checkpointer: AsyncPostgresSaver | None = None


async def init_checkpointer() -> None:
    """
    Opens the connection pool and sets up the checkpointer.
    Called once on application startup.
    """
    global _pool, _checkpointer
    if _pool is not None:
        return
    _pool = AsyncConnectionPool(
        conninfo=DB_URI,
        max_size=20,
        kwargs={"autocommit": True},
        open=False
    )
    await _pool.open()
    _checkpointer = AsyncPostgresSaver(_pool)
    await _checkpointer.setup()


async def close_checkpointer() -> None:
    """
    Closes the connection pool.
    Called once on application shutdown.
    """
    global _pool, _checkpointer
    if _checkpointer and hasattr(_checkpointer, "aclose"):
        await _checkpointer.aclose()
    if _pool:
        await _pool.close()
    _pool = None
    _checkpointer = None


def get_checkpointer() -> AsyncPostgresSaver:
    if _checkpointer is None:
        raise RuntimeError("Checkpointer not initialized")
    return _checkpointer