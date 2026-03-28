import os
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from psycopg_pool import AsyncConnectionPool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

# Database connection configuration
DB_URI = os.getenv("POSTGRES_URI", "postgresql://user:password@localhost:5432/botim_ai")

@asynccontextmanager
async def get_async_checkpointer() -> AsyncGenerator[AsyncPostgresSaver, None]:
    """
    Context manager to yield an AsyncPostgresSaver checkpointer for LangGraph.
    Manages the connection pool automatically.
    
    Usage:
        async with get_async_checkpointer() as checkpointer:
            graph = create_graph(checkpointer)
            await graph.ainvoke(state, config)
    """
    async with AsyncConnectionPool(
        conninfo=DB_URI,
        max_size=20,
        kwargs={"autocommit": True}
    ) as pool:
        saver = AsyncPostgresSaver(pool)
        
        # Setup checkpoint tables if they do not exist
        await saver.setup()
        
        yield saver
