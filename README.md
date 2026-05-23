# Botim AI

Skill-based agentic customer support platform. Routes user messages through a safety guardrail, intent router, and dispatches to the appropriate skill agent (FAQ, general chitchat, or remittance with interrupt support).

## API Endpoints

All application routes are mounted under the `/api` prefix. The bare `/` health check is the only exception.

### Health

| Method | Path | Description  |
| ------ | ---- | ------------ |
| `GET`  | `/`  | Health check |

### Agent

| Method | Path                     | Description                                                      |
| ------ | ------------------------ | ---------------------------------------------------------------- |
| `POST` | `/api/agent/chat`        | Synchronous chat — returns final response                        |
| `POST` | `/api/agent/chat/stream` | Streaming chat via SSE — token-by-token output with trace events |

**Request body** (`/api/agent/chat` and `/api/agent/chat/stream`):

```json
{
  "user_input": "string",
  "user_id": "string",
  "ticket_id": "string",
  "session_id": "string | null",
  "is_admin": false
}
```

### OpenAI Compatible

| Method | Path                         | Description                                                                     |
| ------ | ---------------------------- | ------------------------------------------------------------------------------- |
| `POST` | `/api/v1/chat/completions`   | OpenAI-compatible chat completions. Supports both streaming and non-streaming. |

**Standard OpenAI Payload:**
Compatible with any OpenAI client library. Simply point the `base_url` to `http://localhost:5000/api/v1`.

**Botim-Aware Payload:**
Extend the standard payload with top-level fields for Botim metadata.

```json
{
  "model": "botim-ai",
  "messages": [{ "role": "user", "content": "Hi" }],
  "stream": true,
  "user_id": "string",
  "ticket_id": "string",
  "session_id": "string | null",
  "is_admin": false,
  "input_channel": "text"
}
```

- **Streaming Parity**: When `stream: true` is requested with `is_admin: true`, the endpoint interleaves standard OpenAI chunks with Botim trace events (`event: node_end`, `event: graph`).
- **State Persistence**: Uses the same LangGraph checkpointer as legacy endpoints. History is maintained via `user_id::ticket_id::session_id`.


### Guardrail (debug / test)

| Method | Path             | Description                                                                |
| ------ | ---------------- | -------------------------------------------------------------------------- |
| `POST` | `/api/guardrail` | Run a payload through the two-layer guardrail with selectable layer scope. |

Standalone test surface that bypasses the production wrapper used by `/api/agent/chat`. **No Layer 2 cache lookup, no Langfuse `guardrail_blocked` trace, no agent graph.** Use it to drive payloads through Layer 1 and/or Layer 2 in isolation while inspecting the raw two-layer result — useful for red-team payload development and regex/classifier debugging.

**Request body:**

```json
{
  "user_input": "string",
  "layer": "l1 | l2 | both",
  "business_rules": ["string"]
}
```

| Field            | Type                         | Default  | Description                                                                                                      |
| ---------------- | ---------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `user_input`     | `string`                     | required | Text to validate                                                                                                 |
| `layer`          | `"l1"` \| `"l2"` \| `"both"` | `"both"` | Which layer(s) to run. `l1` = pattern matching only, `l2` = LLM classifier only, `both` = full L1 → L2 pipeline. |
| `business_rules` | `string[] \| null`           | `null`   | Optional business rules forwarded to Layer 2.                                                                    |

**Response:**

```json
{
  "passed": false,
  "blocked_by_layer": 1,
  "layer_run": "both",
  "layer1": {
    "is_safe": false,
    "threat_type": "sql_injection",
    "confidence": 0.95,
    "detected_pattern": "Malicious SQL pattern: ...",
    "message": "..."
  },
  "layer2": null,
  "message": "...",
  "duration_ms": 4
}
```

`blocked_by_layer` is `0` when the input passes, `1` if Layer 1 blocked, `2` if Layer 2 blocked. When Layer 1 blocks, Layer 2 does not run and `layer2` is `null` (early return). When `layer` is `"l1"` or `"l2"` only, the skipped layer's field is `null`.

### Session History

| Method | Path                   | Description                                                          |
| ------ | ---------------------- | -------------------------------------------------------------------- |
| `GET`  | `/api/sessions`        | List all sessions for a user — returns latest checkpoint per session |
| `GET`  | `/api/sessions/detail` | Get full message history for a specific session                      |
| `GET`  | `/api/status`          | Returns active/passive status for the last 20 global sessions        |

**`GET /api/sessions`** — Query params:

| Param     | Type     | Description                                                         |
| --------- | -------- | ------------------------------------------------------------------- |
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

**`GET /api/sessions/detail`** — Query params:

| Param        | Type     | Description                                                                                       |
| ------------ | -------- | ------------------------------------------------------------------------------------------------- |
| `session_id` | `string` | Required. Full thread ID (2-part `user_id::ticket_id` or 3-part `user_id::ticket_id::session_id`) |
| `user_id`    | `string` | Required. Used to verify the session belongs to the requesting user                               |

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

**`GET /api/status`** — Returns the activity status of recent sessions tracked in Langfuse. A session is marked "active" if its last trace was within the last 30 minutes.

**Response:**

```json
{
  "checked_at": "ISO-8601 string",
  "total": 20,
  "active_count": 5,
  "passive_count": 15,
  "sessions": [
    {
      "session_id": "string",
      "status": "active | passive",
      "last_activity": "ISO-8601 string | null"
    }
  ]
}
```

> **Thread ID format:** Sessions use the thread ID as their identifier. Supported formats:
>
> - 2-part: `user_id::ticket_id` (from `/api/agent/chat`)
> - 3-part: `user_id::ticket_id::session_id` (from `/api/agent/chat/stream`)

### Langfuse Traces

| Method | Path                                      | Description                                 |
| ------ | ----------------------------------------- | ------------------------------------------- |
| `GET`  | `/api/langfuse/blocked-traces`            | List guardrail-blocked traces from Langfuse |
| `GET`  | `/api/langfuse/blocked-traces/{trace_id}` | Get a single blocked trace by ID            |

**`GET /api/langfuse/blocked-traces`** — Query params:

| Param            | Type       | Default | Description                    |
| ---------------- | ---------- | ------- | ------------------------------ |
| `page`           | `int`      | `1`     | Page number (1-indexed)        |
| `limit`          | `int`      | `20`    | Items per page (max 100)       |
| `user_id`        | `string`   | —       | Filter by user ID              |
| `session_id`     | `string`   | —       | Filter by session ID           |
| `category`       | `string`   | —       | Filter by guardrail category   |
| `from_timestamp` | `datetime` | —       | Start of time range (ISO 8601) |
| `to_timestamp`   | `datetime` | —       | End of time range (ISO 8601)   |

**Response:**

```json
{
  "items": [
    {
      "trace_id": "string",
      "name": "guardrail_blocked",
      "user_id": "string",
      "session_id": "string",
      "tags": ["guardrail_blocked", "profanity", "TKT-001"],
      "category": "profanity",
      "user_input": "string",
      "blocked_response": "string",
      "details": { "layer1": { "threat_type": "...", "confidence": 0.9 } },
      "timestamp": "ISO-8601 string",
      "latency": 0.001
    }
  ],
  "total": 100,
  "page": 1,
  "limit": 20,
  "total_pages": 5
}
```

> **Note:** Requires `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` environment variables. Returns `503` if Langfuse is not configured.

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

### Eval

```bash
cd botim-ai/eval
cp .env.example .env   # fill in CORE42_API_KEY, LANGFUSE keys, API_BASE_URL
pip install .
uvicorn server:app --host 0.0.0.0 --port 8001 --reload
```

## Developer Workflow

### Local hooks (optional)

Pre-commit hooks give fast local feedback before you push. CI enforces the same checks regardless, so this is optional but recommended.

```bash
pip install pre-commit
pre-commit install
```

Once installed, these hooks run automatically on every `git commit`:

| Hook     | Scope            | What it checks                                                      |
| -------- | ---------------- | ------------------------------------------------------------------- |
| Ruff     | `api/`, `voice/` | Python lint + format (auto-fixes on failure)                        |
| Prettier | `web/`           | TypeScript / CSS / JSON format (auto-fixes on failure)              |
| Oxlint   | `web/`           | TypeScript lint including `no-eval`, `no-new-func`, `no-script-url` |
| Gitleaks | entire repo      | Secrets detection — blocks commit if credentials are found          |

If Ruff or Prettier auto-fixes your files, stage the changes and commit again.

### What runs in CI (every PR and push to main)

**Lint stage** — runs first, fails fast on formatting issues:

| Job        | Tool                                 | Scope            |
| ---------- | ------------------------------------ | ---------------- |
| `ruff`     | `ruff check` + `ruff format --check` | `api/`, `voice/` |
| `prettier` | `prettier --check`                   | `web/`           |
| `oxlint`   | `oxlint`                             | `web/`           |

**Security stage** — runs after lint passes:

| Job         | Tool                                                        | Fails on                                  |
| ----------- | ----------------------------------------------------------- | ----------------------------------------- |
| `pip-audit` | pip-audit                                                   | Any CVE with an available fix             |
| `npm-audit` | npm audit                                                   | High or critical severity CVEs            |
| `bandit`    | Bandit                                                      | Medium+ severity findings not in baseline |
| `semgrep`   | Semgrep (p/python, p/typescript, p/nextjs, p/owasp-top-ten) | Error-level findings; diff-aware on PRs   |
| `gitleaks`  | Gitleaks                                                    | Any secret found in the commit range      |

### Handling CI failures

**Formatting failure** — run the formatter locally and push:

```bash
# Python
ruff format api/ voice/
ruff check --fix api/ voice/

# Web
cd web && npx prettier --write .
```

**Bandit finding** — if the flagged code is a confirmed false positive, update the baseline:

```bash
bandit -r api/ voice/ -ll -f json -o bandit-baseline.json
git add bandit-baseline.json
git commit -m "chore: update bandit baseline"
```

**Dependency CVE** — check if a patched version exists and upgrade. If no fix is available yet and the CVE is not exploitable in your usage, add an ignore entry:

```bash
# pip-audit
pip-audit --ignore-vuln VULN-ID

# npm audit
npm audit --omit=dev  # omit dev-only deps if the vuln is dev-only
```

Document the ignore reason in the PR description.
