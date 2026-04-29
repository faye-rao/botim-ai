# How We Work — botim-ai

botim-ai routes user messages through input guardrails → an intent router → a
universal skill agent that picks the right skill from `api/skills/local/`. Most
engineering work changes one of those three pieces, plus the web console that
exposes traces / playground / analytics, and the voice agent that handles spoken
support. The point of this doc is to make it easy to change those things without
breaking the others.

**One-line version:** read first, change small, verify with traces, ship one
logical scope per commit, push only on the literal word "push".

---

## 1. The three services

| Service     | Path     | Stack                                                                       | "Done" looks like                                                                                                                     |
| ----------- | -------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Agent API   | `api/`   | Python 3.11 · FastAPI · LangGraph · optional PostgreSQL · optional Langfuse | `uvicorn api.app:app --reload` runs, `/agent/chat/stream` returns the right SSE trace for representative cases (golden + adversarial) |
| Voice agent | `voice/` | Python 3.11 · LiveKit · Azure / ElevenLabs TTS                              | a real LiveKit room reaches the expected utterance with no regression in TTS latency (`voice/tts_latency_results_v2.md`)              |
| Web console | `web/`   | Next.js 15 · React 19 · Mantine 9 · TypeScript                              | `npm run dev` (port 3001), changed page works in **both** Mantine color schemes, and any new API call goes through `web/lib/`         |

Local dev does **not** require PostgreSQL or Langfuse. Both degrade gracefully
when their env vars are unset (in-memory state, no-op tracing). Don't write code
that assumes they're set.

---

## 2. Before you start

Read these in order. Skip what isn't relevant to your change.

| Source                                                                               | When                                                                                                                                  |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                                                                          | First time in the repo, or when stack/endpoints/CI changed since you last looked. The endpoint tables here are the public contract.   |
| `api/agents/graph.py` · `routing.py` · `guardrails.py` · `nodes/` · `skill_agent.py` | Before touching agent behavior. The flow is small enough to read in one sitting: `router → skill_agent → (router again \| END)`.      |
| `api/skills/local/<skill>/` (`SKILL.md`, `soul.md`, prompts, tools, scripts)         | Before changing that skill. The prompt **is** the spec — read it before changing it.                                                  |
| `api/routes/agent.py`, `api/routes/history.py`, `api/routes/livekit.py`              | Before changing what the API exposes. Note guardrails run at the API boundary too, not only inside the graph.                         |
| `web/theme.ts` and the page you're editing                                           | Before any frontend work.                                                                                                             |
| `voice/voice_agent_*.py`, `voice/tts_latency_results_v2.md`                          | Before touching voice — multiple agent variants exist (Azure, ElevenLabs, smart-turn, env-driven). Confirm which one you're changing. |
| Recent `git log -- <file_or_dir>`                                                    | Always cheaper than guessing why something is the way it is.                                                                          |

If you find yourself wishing for a `CLAUDE.md`, `docs/ROADMAP.md`,
`docs/AI_POSTMORTEM.md`, `docs/CHANGELOG.md`, or `web/DESIGN.md` and you'd put
real content in it, create that file as part of your change. Empty placeholder
files are worse than absence.

---

## 3. Change loops

Every non-trivial change has a shape. Match it.

### 3.1 Skill change (prompt or tool surface)

The most common kind of work, and the most slippery — prompts are
non-deterministic spec.

1. Open the skill directory. Read `SKILL.md`/`soul.md`, the prompt assembly, and
   the tool list.
2. State the user-visible delta in one sentence — _"the FAQ skill should hand
   off to a human after two unhelpful answers"_. That sentence is your
   acceptance criterion.
3. Make the smallest prompt or tool change that satisfies it.
4. Run the API locally (`uvicorn api.app:app --host 0.0.0.0 --port 5000 --reload`).
5. Hit `/agent/chat/stream` with three payloads:
   - **Golden** — the change should fire.
   - **Regression** — pre-existing behavior should still work.
   - **Adversarial** — guardrail or graceful-degradation should catch it.
6. If Langfuse is configured, open the trace and confirm the right node fired
   with the right tool call shape. Save the trace link in your PR description.
7. Update tests in `api/tests/{agent,integration,mcp}/` for things that don't
   need an LLM round-trip (tool input/output schemas, routing decisions, state
   transitions). Don't write tests that assert exact LLM-generated strings.

### 3.2 Routing or guardrail change — high blast radius

Every user message goes through both. Treat changes here as changes to the
contract.

1. Re-read `api/agents/routing.py`, `api/agents/guardrails.py`, and
   `api/agents/nodes/{routing,guardrails}.py` end-to-end before editing.
2. Write down the current behavior — which intents resolve to which skills,
   what the guardrail blocks at the API boundary vs. inside the graph. If you
   can't write that down, you don't yet understand it well enough to change it.
3. Make the change.
4. Run a fixed set of representative messages through `/agent/chat` and confirm
   the resolved skill matches expectation for each. Add the failing/changed
   cases to the test suite **before** merging.
5. If you change the intent set, grep `api/skills/local/`, `api/routes/`, and
   `web/` for any hardcoded intent name. Silent intent drift is a class of bug.
6. Don't bypass `pre_output_guardrail` "just this once." The guardrail is the
   contract.

### 3.3 Web console change

1. `cd web && npm run dev` (port 3001). Don't trust `npm run build` as proof
   the feature works — it only proves it compiles.
2. Click through every page that imports a changed component or hits a changed
   API path: `playground.tsx`, `traces.tsx`, `evaluation.tsx`, `tools.tsx`,
   `analytics/`.
3. Toggle the Mantine color scheme and confirm the change is legible in both.
4. New API calls go through the existing client in `web/lib/`. If no client
   exists for that path, propose adding one — don't inline `fetch()` in the
   component.
5. Surface errors in the UI (`err.message` in a Mantine `Notification` or
   inline state). No silent `console.error` followed by a hardcoded fallback.

### 3.4 Voice change

1. Identify which agent variant you're changing — `voice_agent_azure.py`,
   `voice_agent_eleven_labs.py`, `voice_agent_smart_turn.py`,
   `voice_agent_env.py`, or the LangGraph wrapper `langgraph_llm.py`. "Voice"
   is not one thing in this repo.
2. Run a real LiveKit room. Compile-time success is meaningless for audio.
3. If your change could affect TTS latency or turn-taking, re-run the latency
   comparison and update `voice/tts_latency_results_v2.md` (and the `.csv`).
   Don't claim a perf change without numbers.
4. Never log raw audio bytes or full transcripts at INFO. PII risk.

### 3.5 Infra / CI / dependency change

1. The mirror is real — `.github/workflows/{lint,security}.yml` is the source
   of truth, `.gitlab-ci.yml` mirrors it (the file says so at the top). If you
   change one, change the other in the same commit.
2. `bandit-baseline.json` only changes when you've **verified** a finding is a
   true false positive. Document why in the commit message.
3. Pre-commit hooks auto-fix on failure for ruff and prettier. Stage the
   autofixed files and recommit. Don't `--no-verify`.
4. Pinned dep bumps go in their own commit, separate from feature work.

---

## 4. Bug workflow

1. **Diagnose before fixing.** A typical chat regression has many possible
   failure points: web → API route → guardrail (boundary) → router →
   skill_agent → tool → tracer. Don't write code until you know which layer.
2. **Reproduce it.** Capture the exact `user_input`, `user_id`, `ticket_id`,
   `session_id` that triggered the bug. Note: thread IDs come in **two valid
   forms** — 2-part `user_id::ticket_id` (from `/agent/chat`) and 3-part
   `user_id::ticket_id::session_id` (from `/agent/chat/stream`). If your
   reproduction or fix only handles one, you have half a fix.
3. **Use traces first.** If Langfuse is configured, the trace usually points
   at the failing node before you read source. Save the trace link.
4. **Smallest change that resolves it.** One bug, one fix. Resist "while I'm
   in here."
5. **Add a test that would have caught it** — especially for routing,
   guardrail, tool-shape, and session-resolution regressions. Assert exact
   values; "function was called" is not a useful assertion.
6. **If the bug class could recur**, write the lesson down somewhere durable.
   A comment at the gotcha, a note in `README.md`, or — when there's enough
   material — start `docs/AI_POSTMORTEM.md`. Create the file when you have
   something to put in it, not before.

When you're stuck: two or three failed attempts on the same problem is the
signal to re-examine assumptions, not to keep patching.

---

## 5. Commit and push discipline

### Message format

`<type>(<scope>): <imperative subject>` — under ~70 chars.

- **type:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`
- **scope (optional):** `api`, `web`, `voice`, `agents`, `skill`, `guardrail`,
  `routing`, `tracing`, `infra`, `ci`
- Body is optional, 1–3 lines. Its job is to **point** at context (a key
  file, a Langfuse trace link, a CVE) — not to re-narrate the diff.
  `git show --stat` lists files; the body carries rationale.

### Scope boundaries

One commit = one complete logical scope. Not one file, not one edit — one
scope. If a scope is closed and the next task is different, commit. If you're
mid-scope and something compiles, hold. When asked to commit mid-scope,
confirm: bundle the WIP, or wait?

### Don't

- Don't add `Co-Authored-By` lines.
- Don't `git add -A` or `git add .` — stage by name. Easy to accidentally
  include `api/.env`, `**/__pycache__`, `*.egg-info`, `web/.next/`, or the
  semgrep/bandit report artifacts. Gitleaks is a backstop, not a substitute.
- Don't amend a pushed commit.
- Don't skip pre-commit hooks (`--no-verify`). If a hook fails, fix the cause.
  See `.pre-commit-config.yaml` — ruff, prettier, oxlint, bandit, gitleaks,
  plus YAML/TOML/whitespace hygiene.
- Don't force-push `main`. Force-pushing a feature branch is fine with consent.

### The push gate

`git push` requires the **literal word "push"** from the operator. Ambiguous
phrasing — "ship it", "deploy", "send it", "push to GitLab" — does not
authorize a `git push` by itself; those words might mean a Jenkins redeploy,
a docker build, a branch merge, or a tag. When unclear: commit locally,
surface the SHA, and ask "push to origin now?"

This repo has both a GitHub remote and a GitLab mirror. Default target is
whatever `origin` resolves to; if the operator wants the other, they'll say so.

---

## 6. CI

Full job list lives in `README.md`. Source of truth is GitHub Actions; GitLab
CI mirrors it.

| Stage    | Local hook            | CI job                                                           | Scope            |
| -------- | --------------------- | ---------------------------------------------------------------- | ---------------- |
| Lint     | ruff (pre-commit)     | `ruff`                                                           | `api/`, `voice/` |
| Lint     | prettier (pre-commit) | `prettier`                                                       | `web/`           |
| Lint     | oxlint (pre-commit)   | `oxlint`                                                         | `web/`           |
| Security | bandit (pre-commit)   | `bandit` (with baseline)                                         | `api/`, `voice/` |
| Security | —                     | `pip-audit`                                                      | `api/`, `voice/` |
| Security | —                     | `npm-audit` (high+ only)                                         | `web/`           |
| Security | —                     | `semgrep` (p/python · p/typescript · p/nextjs · p/owasp-top-ten) | repo             |
| Security | gitleaks (pre-commit) | —                                                                | repo             |

If a CI job is wrong, fix it in `.github/workflows/` first, then sync the
GitLab job in the same commit.

---

## 7. The "never" list

Each of these is the fingerprint of a likely bug.

**Frontend (`web/`):**

- Never inline `fetch()` if a client exists in `web/lib/` for that path.
- Never swallow errors silently (`console.error` + continue, hardcoded
  fallback strings). Surface `err.message` to the operator.
- Never hand-roll component styles when Mantine 9 primitives or `web/theme.ts`
  cover it.
- Never ship a color that's invisible under either Mantine color-scheme.
- Never break the SSE event-shape consumer without re-reading
  `api/routes/agent.py` to see what the server actually emits.

**Agent API (`api/`):**

- Never `except Exception: pass`. Either surface or raise. Silent failures
  turn config bugs into invisible 100% failure modes.
- Never bypass the guardrail (boundary or graph node) for "just this one"
  scenario.
- Never assume a tool returned the schema it documented — validate at the
  boundary in `api/skills/local/<skill>/`. The router and graph trust these
  shapes.
- Never change the routing intents (`api/agents/routing.py`) without running
  the test fixtures and grepping `web/` for hardcoded intent names.
- Never hold a database session across LangGraph node boundaries — open a
  new session per node operation when the pool may not survive it.
- Never change a skill's prompt or tool contract without updating its tests
  in the **same commit**. Prompt edits are spec edits.

**Voice (`voice/`):**

- Never block the LiveKit event loop with sync I/O. TTS and turn-taking are
  latency-critical.
- Never log raw audio bytes or full transcripts at INFO.

**Domain:**

- Never assume a thread ID is 2-part or 3-part. Both forms must resolve in
  `/sessions` and `/sessions/detail`.
- Never assume a single ticket = a single session.

**Process:**

- Never commit uninvited. Wait for the ask.
- Never push uninvited. Wait for the literal word "push".
- Never skip pre-commit hooks.
- Never commit anything matching `*.env` other than `*.env.example`.

---

## 8. When in doubt

- Two or three failed attempts means the framing is wrong, not that you need
  a fourth attempt. Stop and re-read the surrounding code.
- Prefer the minimal reversible action. Local edits and test runs are cheap;
  force-pushes, prod deploys, and DB migrations are not.
- If something looks weirdly broken, your assumption is wrong before the tool
  is. The bug is always in the step you didn't check.
- If the operator says "really?" about something you wrote, they've usually
  already read the code. Default to verifying, not defending.

---

## 9. One-page summary

- Read the README and the surrounding source before you start. Read the
  skill's prompt before changing the skill.
- State the user-visible delta in one sentence; that's your acceptance
  criterion.
- For prompt/skill changes: golden + regression + adversarial via
  `/agent/chat/stream`, with a Langfuse trace link if available.
- For routing/guardrail changes: write down the current behavior before
  changing it, add the new cases to tests before merging.
- For web changes: actually click through, in both Mantine color schemes.
- For voice changes: real LiveKit room, real numbers.
- One commit = one scope. Short message + short body. No `Co-Authored-By`.
- Push only on the literal word "push".
- Diagnose before fixing. Reproduce with the exact thread-ID form. Trace
  first.
- When stuck, stop and ask.

Everything else is elaboration.
