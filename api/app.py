from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routes.agent import lifespan
from .routes.agent import router as agent_router
from .routes.history import router as history_router
from .routes.livekit import router as livekit_router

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

app.include_router(history_router)
app.include_router(agent_router)
app.include_router(livekit_router)


@app.get("/")
async def health_check():
    return {"status": "ok", "message": "Botim AI API is running"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api.app:app", host="0.0.0.0", port=5000, reload=True)  # nosec S104  # noqa: S104
