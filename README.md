# Botim AI

Skill-based agentic customer support platform. Routes user messages through a safety guardrail, intent router, and dispatches to the appropriate skill agent (FAQ, general chitchat, or remittance with interrupt support).

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/` | Health check |
| `POST` | `/agent/chat` | Synchronous chat — returns final response |
| `POST` | `/agent/chat/stream` | Streaming chat via SSE — token-by-token output with trace events |

**Request body** (`/agent/chat` and `/agent/chat/stream`):

```json
{
  "user_input": "string",
  "user_id": "string",
  "ticket_id": "string",
  "session_id": "string | null",
  "is_admin": false
}
```

## Running Locally

**Prerequisites**: Python 3.11+, Node.js 18+

### API

```bash
cd botim-ai
cp api/.env.example api/.env   # fill in OPENAI_API_KEY and BASE_MODEL_NAME
pip install -r api/requirements.txt
uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload
```

PostgreSQL and Langfuse are optional — the API falls back to in-memory state and no-op tracing when their env vars are not set.

### Web

```bash
cd botim-ai/web
echo "NEXT_PUBLIC_API_URL=http://localhost:5000" > .env.local
npm install
npm run dev
```