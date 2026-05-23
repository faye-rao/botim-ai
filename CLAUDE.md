# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo Layout

Three independently-deployable services plus an nginx fronting them:

- `api/` — FastAPI app, LangGraph orchestration, skill registry, guardrails, eval harness. Python 3.11+.
- `web/` — Next.js 15 / React 19 / Mantine admin UI (playground, sessions, traces, alerts, eval, rules). Runs on port 3001.
- `voice/` — LiveKit voice agent (separate process; talks to `api/` over HTTP). Python 3.11+.
- `nginx/` — reverse proxy used in the docker-compose deploy.

The README at the repo root is the authoritative source for all HTTP endpoints, request/response shapes, and the developer workflow (pre-commit + CI). Skim it before making API-surface changes.

## Common Commands

```bash
# API (port 5000) — needs api/.env (copy from api/.env.example)
uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload

# Web (port 3001)
cd web && npm install && npm run dev

# Lint / format (CI runs the same)
ruff check api/ voice/         # lint
ruff format api/ voice/        # auto-format
cd web && npx prettier --write . && npx oxlint

# Tests — pyproject.toml sets asyncio_mode=auto, so async tests "just work"
cd api && pytest                            # all api tests
cd api && pytest tests/agent/test_skill_agent.py::test_name -v
cd api && pytest tests/mcp/                 # MCP-only

# Bandit baseline regen (after auditing flagged code as false-positive)
bandit -r api/ voice/ -ll -f json -o bandit-baseline.json
```

Pre-commit hooks (`pip install pre-commit && pre-commit install`) run Ruff, Prettier, Oxlint, Bandit (against the baseline), and Gitleaks. CI enforces the same.

## Architecture — How a Request Flows

The API is a **two-tier LangGraph orchestration with a universal skill subgraph**. There is exactly **one** subgraph that handles every skill; there are no domain-specific subgraphs by default (one optional escape hatch exists, see "Subgraph skills" below).

```
POST /api/v1/agent/chat
  → guardrail (Layer 1 regex → Layer 2 LLM)    api/agents/guardrails/
  → router node (LLM classifies → current_domain) api/agents/nodes/routing.py
  → skill_agent subgraph                        api/agents/skill_agent.py
        ├─ intent_router  (CONTINUE / SWITCH / fresh classification)
        ├─ agent_node     (LLM bound to skill's allowed_tools)
        └─ tool_node      (ToolNode; loops back to agent_node)
  → if state.error_message == ROUTE_TO_MAIN → loop back to router
  → else → END
```

Key files to read together when touching orchestration:
- `api/agents/graph.py` — main graph wiring; `_route_after_skill` checks for the `ROUTE_TO_MAIN` sentinel.
- `api/agents/skill_agent.py` — the universal subgraph; `_classifier_llm` (small) for CONTINUE/SWITCH and intent classification, `_agent_llm` (BASE_MODEL_NAME, streaming) for the actual conversation.
- `api/agents/state.py` — `AgentState` TypedDict. Notable fields: `confirmed_transfer` (locked after first `get_transaction` to prevent re-fetch), `active_skill`/`active_skill_name`, `internal_hop_count` (guards against infinite skill-to-skill hops within one subgraph invocation), `language`, `metadata.input_channel` ("voice" triggers `VOICE_GUIDELINES` injection).
- `api/agents/routing.py` — `ROUTE_TO_MAIN` sentinel and the `route_to_main` tool that every skill can call to hand control back.

### Skill registry

Skills live in `api/skills/local/<skill-name>/SKILL.md` with YAML frontmatter (`name`, `description`, `allowed-tools`, optional `type: subgraph`). `SkillRegistry.scan_skills()` (`api/skills/registry.py`) reads them at startup and on hot-reload. The Tier-1 router prompt is built from the catalog descriptions; the Tier-2 prompt is the SKILL.md body injected as a SystemMessage.

- **Adding a skill**: drop a new `SKILL.md` folder, then `POST /admin/reload/skills` (or restart). Validation logs WARNINGs for any `allowed-tools` not present in the merged tool map.
- **Subgraph skills**: `type: subgraph` with `module` + `factory` keys loads and compiles a custom LangGraph. Treat as an escape hatch — the default is the universal agent.
- **Local Python tools** for a skill: `<skill-dir>/scripts/mock_tools.py`. Anything decorated with `@tool` is auto-registered. Shared mocks live in `api/skills/local/scripts/mock_tools.py`.

### Tool sources (merged in this priority order)

`api/core/mcp_loader.py` builds a unified `tools_map` from, in order: **MOCK_TOOLS → NATIVE_TOOLS → `route_to_main` → MCP tools** (MCP wins on name collision). MCP servers are configured in `api/mcp_servers.json` with `${ENV_VAR}` placeholders. Servers tagged `"_auth": "dynamic_bearer"` get a live token injected from `api/skills/token_manager.py` (the CS Connector OAuth flow).

- **Adding an MCP server**: edit `mcp_servers.json`, set the env vars, then `POST /admin/reload/mcp`. The graph is rebuilt against the new tool map.
- Servers with empty/invalid URLs after interpolation are skipped with a clear warning — the API stays up even if one MCP backend is misconfigured.

### Guardrails (two layers, fail-closed)

`api/agents/guardrails/guardrail_manager.py` runs Layer 1 (regex/pattern, fast, ~ms) then Layer 2 (LLM classifier via `GUARDRAIL_MODEL_NAME`). Layer 1 blocking short-circuits — Layer 2 is not invoked. Layer 2 has a 5-min LRU cache (`_layer2_cache`, max 512). On Layer 2 exception the call **fails closed** (treated as blocked). Blocked requests are traced to Langfuse via `log_guardrail_blocked` in `api/routes/agent.py`. The standalone `POST /api/v1/guardrail` endpoint bypasses caching and the agent — use it for red-team / regex tuning.

### State persistence

`api/memory/checkpointer.py` uses `AsyncPostgresSaver` when `POSTGRES_URI` is set, otherwise falls back to `InMemorySaver` (dev mode — sessions don't survive restart). Thread IDs use `user_id::ticket_id` (sync) or `user_id::ticket_id::session_id` (streaming). All session-history queries in `api/routes/history.py` rely on this convention.

### Tracing & GRAS

- `api/tracing/langfuse_setup.py` provides a Langfuse `CallbackHandler` when keys are configured; otherwise a `_NoOpHandler` so the rest of the pipeline doesn't branch.
- `api/gras/` is the **Guardrail Review & Analysis System** — an offline reviewer console. It is **not** in the runtime guardrail path; it stores alerts/rules in memory and is auto-seeded at startup (disable with `GRAS_AUTO_SEED=0`, useful for tests).

### OpenAI-compatible endpoint

`api/routes/openai_compat.py` accepts a vanilla OpenAI `chat/completions` payload AND a Botim-extended variant (with top-level `user_id`/`ticket_id`/`session_id`/`is_admin`/`input_channel`). When `stream: true` + `is_admin: true`, the SSE stream interleaves OpenAI chunks with `event: node_end` / `event: graph` trace events. It uses the same checkpointer as `/agent/chat`, so history is shared.

### Hot-reload triggers

- `POST /admin/reload/mcp` → re-read `mcp_servers.json`, reconnect, rebuild tool map, recompile graph.
- `POST /admin/reload/skills` → re-scan `api/skills/local/`, revalidate declared tools.

Both rebuild the compiled graph (`_build_and_store_graph` in `api/routes/agent.py`).

## Conventions That Aren't Obvious From The Code

- **Ruff config lives at repo root (`ruff.toml`)** and is shared by `api/` and `voice/`. `api/ruff.toml` only adds per-file overrides. Don't duplicate rules.
- **Line length is 118**, not 88. Several files (`layer1_security.py`, `layer2_llm_classifier.py`) have additional `E501` exemptions because regex patterns and prompts legitimately exceed it.
- **Commented-out code is intentionally preserved in some places** (`ERA001` is globally disabled). Don't reflexively delete commented blocks — confirm with the surrounding context first.
- **Ambiguous-unicode warnings (`RUF001/2/3`) are disabled** because Turkish prompts and FAQ content live in the codebase.
- **`api/routes/agent.py` and `api/agents/skill_agent.py` are exempt from `PLR0912`/`PLR0915`** (large branch/statement counts) by design — they are state-machine handlers, not candidates for reflexive splitting.
- **Voice mode behavior is controlled by `metadata.input_channel == "voice"`**, which causes `VOICE_GUIDELINES` (in `state.py`) to be prepended to system prompts — no markdown, short sentences, spell out numbers/currency.
- **Confirmed transfers are locked**: once `get_transaction` succeeds and writes to `state.confirmed_transfer`, the agent must not re-fetch on subsequent turns. This is core to multi-turn remittance flows.
- **Postgres and Langfuse are both optional** in dev. If something silently no-ops in your local run, check that the relevant env vars are set.
