# Botim AI

Skill-based agentic customer support platform. Routes user messages through a safety guardrail, intent router, and dispatches to the appropriate skill agent (FAQ, general chitchat, or remittance with interrupt support).

## API Endpoints

### Agent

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

### Session History

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/sessions` | List all sessions for a user — returns latest checkpoint per session |
| `GET` | `/sessions/detail` | Get full message history for a specific session |

**`GET /sessions`** — Query params:

| Param | Type | Description |
|-------|------|-------------|
| `user_id` | `string` | Required. Returns sessions whose thread ID starts with this user ID |

**Response:**
```json
{
  "sessions": [
    {
      "session_id": "string",
      "title": "string",
      "created_at": "ISO-8601 string",
      "message_count": 0,
      "last_domain": "string | null"
    }
  ]
}
```

**`GET /sessions/detail`** — Query params:

| Param | Type | Description |
|-------|------|-------------|
| `session_id` | `string` | Required. Full thread ID (2-part `user_id::ticket_id` or 3-part `user_id::ticket_id::session_id`) |
| `user_id` | `string` | Required. Used to verify the session belongs to the requesting user |

**Response:**
```json
{
  "session_id": "string",
  "message_count": 0,
  "last_domain": "string | null",
  "messages": [
    {
      "type": "user | agent | system | tool",
      "content": "string",
      "timestamp": "ISO-8601 string",
      "domain": "string | null",
      "intent": "string | null"
    }
  ]
}
```

> **Thread ID format:** Sessions use the thread ID as their identifier. Supported formats:
> - 2-part: `user_id::ticket_id` (from `/agent/chat`)
> - 3-part: `user_id::ticket_id::session_id` (from `/agent/chat/stream`)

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