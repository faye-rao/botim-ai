from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .routes.agent import router as agent_router, lifespan
from .routes.history import router as history_router

app = FastAPI(
    title="Botim AI Agent Platform",
    description="LangGraph Agent orchestration with Skills & Tracing",
    version="1.0.0",
    lifespan=lifespan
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

@app.get("/")
async def health_check():
    return {"status": "ok", "message": "Botim AI API is running"}

if __name__ == '__main__':
    import uvicorn
    uvicorn.run("api.app:app", host="0.0.0.0", port=5000, reload=True)