# CLAUDE.md — Hard rules for botim-ai

botim-ai is a skill-based agentic customer-support platform: input guardrails →
intent router → universal skill agent (`api/skills/local/`), with a Next.js
console (`web/`) and a LiveKit voice agent (`voice/`).

Process and rationale live in `WORKFLOW.md`. This file is the short list of
red lines and project-specific gotchas. When something here contradicts a
generic instinct, this file wins.

---

## Red lines (process)

- **Push gate:** `git push` only on the **literal word "push"**. "Ship", "deploy",
  "send it", "push to GitLab" do **not** authorize a git push.
- **Commit gate:** never commit uninvited. Wait for the ask. When asked to
  commit mid-scope, confirm: bundle the WIP, or wait?
- Never add `Co-Authored-By` lines.
- Never `git add -A` or `git add .` — stage by name. Easy to leak `api/.env`,
  `**/__pycache__`, `*.egg-info`, `web/.next/`, semgrep/bandit reports.
- Never `--no-verify` past pre-commit hooks. If a hook fails, fix the cause.
- Never force-push `main`. Force-pushing a feature branch needs explicit consent.
- Never commit anything matching `*.env` other than `*.env.example`.
- Never amend a pushed commit.

## Red lines (code)

- Never `except Exception: pass` (or equivalent silent swallow). Either surface
  to the caller or raise.
- Never bypass guardrails "just this once". They run in **three** places —
  API boundary (`api/routes/agent.py`), graph node
  (`api/agents/nodes/guardrails.py`), and the `pre_output_guardrail` skill.
- Never change routing intents (`api/agents/routing.py`) without (a) running
  the test fixtures and (b) grepping `api/skills/local/` and `web/` for any
  hardcoded intent name. Silent intent drift is a class of bug.
- Never change a skill's prompt or tool contract without updating the relevant
  tests in **the same commit**. The prompt is the spec.
- Never assume a tool returned the schema it documented — validate at the
  skill boundary in `api/skills/local/<skill>/`.
- Never inline `fetch()` in `web/` when a client exists in `web/lib/`. If no
  client exists for that path, propose adding one — don't inline.
- Never swallow errors silently in the UI (`console.error` + continue,
  hardcoded fallback strings). Surface `err.message` in a Mantine
  `Notification` or inline error state.
- Never hand-roll styles when Mantine 9 primitives or `web/theme.ts` cover it.
  Test both color schemes.
- Never block the LiveKit event loop with sync I/O.
- Never log raw audio or full transcripts at INFO (PII).
- Never write tests that assert exact LLM-generated strings.

---

## Project gotchas (not obvious from the code)

- **Thread IDs come in two forms** — 2-part `user_id::ticket_id` (from
  `/agent/chat`) and 3-part `user_id::ticket_id::session_id` (from
  `/agent/chat/stream`). Both must resolve in `/sessions` and
  `/sessions/detail`. A fix that handles only one is half a fix.
- **PostgreSQL and Langfuse are optional.** The API falls back to in-memory
  state and no-op tracing when their env vars are unset. Don't write code
  that assumes either is configured.
- **The graph is small:** `router → skill_agent → (router again | END)`.
  There is no per-domain subgraph — the universal skill agent handles every
  skill. Read `api/agents/graph.py` before suggesting structural changes.
- **Voice is not one thing.** Four variants live side by side in `voice/`:
  `voice_agent_azure.py`, `voice_agent_eleven_labs.py`,
  `voice_agent_smart_turn.py`, `voice_agent_env.py`. Confirm which one is in
  scope before editing.
- **CI mirror is real.** `.github/workflows/{lint,security}.yml` is source of
  truth; `.gitlab-ci.yml` mirrors it. If you change one, change the other in
  the **same commit**.
- **`bandit-baseline.json` is signed-off territory.** It changes only when
  you've verified a finding is a true false positive. Document the reason in
  the commit message.

---

## "Done" verification (per service)

Build / type-check / lint passing is **not** verification.

- **API change** — run `uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload`
  and hit `/agent/chat/stream` with three payloads: golden (change should
  fire), regression (old behavior still works), adversarial (guardrail or
  graceful-degradation handles it). Save a Langfuse trace link if available.
- **Web change** — `cd web && npm run dev` (port 3001), click through every
  page that imports the changed component or hits the changed API path,
  toggle Mantine color scheme.
- **Voice change** — exercise a real LiveKit room. If TTS latency or
  turn-taking could be affected, re-run the comparison and update
  `voice/tts_latency_results_v2.{md,csv}`.

---

## Commit format

`<type>(<scope>): <imperative subject>` — under ~70 chars.

- **type:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`
- **scope (optional):** `api`, `web`, `voice`, `agents`, `skill`, `guardrail`,
  `routing`, `tracing`, `infra`, `ci`
- Body is optional, 1–3 lines, **points** at context (key file, trace link,
  CVE) — does not re-narrate the diff.

One commit = one complete logical scope. Not one file, not one edit.

---

## When in doubt

- Two or three failed attempts means the framing is wrong. Stop and re-read
  the surrounding code.
- Prefer the minimal reversible action.
- If something looks weirdly broken, your assumption is wrong before the tool
  is. The bug is always in the step you didn't check.

For the long version of any of the above — including change loops by service
and the bug-workflow — see `WORKFLOW.md`.
