from __future__ import annotations

from contextlib import asynccontextmanager
import logging
import os
import asyncio
import sys
from pathlib import Path

from dotenv import load_dotenv

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

load_dotenv(Path(__file__).parent / ".env")

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from .gras.seed import populate as gras_populate  # noqa: E402
from .routes.agent import lifespan as agent_lifespan  # noqa: E402
from .routes.agent import router as agent_router  # noqa: E402
from .routes.gras import router as gras_router  # noqa: E402
from .routes.history import router as history_router  # noqa: E402
from .routes.livekit import router as livekit_router  # noqa: E402
from .routes.langfuse_traces import router as langfuse_traces_router  # noqa: E402
from .routes.guardrail import router as guardrail_router  # noqa: E402
from .routes.openai_compat import router as openai_compat_router  # noqa: E402
from .routes.eval import router as eval_router  # noqa: E402

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # GRAS in-memory store has no persistence — auto-seed on boot so the
    # /rules and /alerts pages have something to show. Disable with
    # GRAS_AUTO_SEED=0 (e.g., in tests).
    if os.getenv("GRAS_AUTO_SEED", "1") != "0":
        try:
            counters = gras_populate()
            logger.info("GRAS auto-seed: %s", counters)
        except Exception as e:
            logger.error("GRAS auto-seed failed: %s", e, exc_info=True)

    async with agent_lifespan(app):
        yield


app = FastAPI(
    title="Botim AI Agent Platform",
    description="LangGraph Agent orchestration with Skills & Tracing",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(history_router, prefix="/api/v1")
app.include_router(agent_router, prefix="/api/v1")
app.include_router(livekit_router, prefix="/api/v1")
app.include_router(gras_router, prefix="/api/v1")
app.include_router(langfuse_traces_router, prefix="/api/v1")
app.include_router(guardrail_router, prefix="/api/v1")
app.include_router(openai_compat_router, prefix="/api/v1")
app.include_router(eval_router, prefix="/api/v1")


@app.get("/")
async def health_check():
    return {"status": "ok", "message": "Botim AI API is running"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api.app:app", host="0.0.0.0", port=5000, reload=True)  # nosec S104  # noqa: S104
