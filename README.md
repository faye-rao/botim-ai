# Botim AI

Skill-based agentic customer support platform. Routes user messages through a safety guardrail, intent router, and dispatches to the appropriate skill agent (FAQ, general chitchat, or remittance with interrupt support).

## API Endpoints

### Agent

| Method | Path                 | Description                                                      |
| ------ | -------------------- | ---------------------------------------------------------------- |
| `GET`  | `/`                  | Health check                                                     |
| `POST` | `/agent/chat`        | Synchronous chat — returns final response                        |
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

| Method | Path               | Description                                                          |
| ------ | ------------------ | -------------------------------------------------------------------- |
| `GET`  | `/sessions`        | List all sessions for a user — returns latest checkpoint per session |
| `GET`  | `/sessions/detail` | Get full message history for a specific session                      |
| `GET`  | `/status`          | Returns active/passive status for the last 20 global sessions        |

**`GET /sessions`** — Query params:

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

**`GET /sessions/detail`** — Query params:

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

**`GET /status`** — Returns the activity status of recent sessions tracked in Langfuse. A session is marked "active" if its last trace was within the last 30 minutes.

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
