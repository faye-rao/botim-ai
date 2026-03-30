from fastapi import FastAPI
from .routes.agent import router as agent_router, lifespan


# Initialize the FastAPI application
app = FastAPI(
    title="Botim AI Agent Platform",
    description="LangGraph Agent orchestration with Skills & Tracing",
    version="1.0.0",
    lifespan=lifespan
)

# Include channel routers
app.include_router(agent_router)

@app.get("/")
async def health_check():
    return {"status": "ok", "message": "Botim AI API is running"}

if __name__ == '__main__':
    import uvicorn
    # Run the development server
    uvicorn.run("api.app:app", host="0.0.0.0", port=5000, reload=True)