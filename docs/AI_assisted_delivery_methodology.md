# AI-Assisted Feature Delivery — A Methodology Note

> Audience: engineers on the botim-ai team who haven't worked with Claude Code on this repo yet.
> Source: end-to-end delivery of the GRAS (Guardrail Review & Analysis System) module on 2026-04-28 — spec, PRD, code.
> Purpose: reproduce this loop on the next feature without re-discovering the gotchas.

---

## TL;DR — the loop in one diagram

```
  external spec (.docx, image, scribble)
            │
            ▼
   [Phase 1] Adapt spec → in-house PRD            ── docs/PRD_<X>_zh.md
            │
            ▼
   [Phase 2] Plan with explicit tasks             ── TaskCreate
            │
            ▼
   [Phase 3] Build with verification gates        ── code + tsc + TestClient
            │
            ▼
   [Phase 4] Hand-off test checklist              ── docs/<X>_测试清单.md
            │
            ▼
   [Phase 5] Capture learnings as durable memory  ── MEMORY index + per-topic files
```

Four things make this work: **read first / adapt to house style / verify with real checks / no uninvited mutations.**

---

## Phase 1 — Adapt the external spec to in-house style

External specs (vendor docs, copies from another project, AI-generated drafts) are usually written in **someone else's stack and conventions**. Don't copy verbatim — adapt.

**The ritual**:

1. Extract the spec content (in our case, a `.docx` unzipped to its `document.xml` and parsed for paragraphs + headings).
2. Survey what's actually in the repo before writing a single line of PRD:
   - Frontend stack (`web/package.json`, `web/theme.ts`, the patterns in existing pages)
   - Backend stack (`api/pyproject.toml`, the route file shapes in `api/routes/`)
   - Layout / nav scaffolding (`web/components/Layout/`)
   - Hard rules in `CLAUDE.md` and `WORKFLOW.md`
3. Write the PRD in-house — explicitly call out where you **diverge from the original spec** and why.

**Example divergences from the GRAS spec**:

| Spec said                      | We wrote                                                    | Reason                                                                         |
| ------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Vite + React Router + Tailwind | Next.js 15 pages router + Mantine 9                         | Match `web/`                                                                   |
| TanStack Query                 | Plain fetch via `web/lib/gras.ts`                           | Match `web/lib/langfuse.ts` style                                              |
| SQLite, single `app.py`        | Optional Postgres + in-memory fallback, modular `api/gras/` | Match LangGraph checkpointer pattern; honor "Postgres optional" CLAUDE.md rule |
| Ports 8000 / 5173              | 5000 / 3001                                                 | Match existing botim-ai dev convention                                         |

The PRD ends up traceable both ways — section headers map back to the spec, and a "Project Gotchas" appendix maps to `CLAUDE.md` red lines.

**Deliverable**: `docs/PRD_<feature>_zh.md`. Living doc — update when scope changes.

---

## Phase 2 — Plan as explicit tasks before code

Before touching files, enumerate work packages. We use Claude Code's `TaskCreate` tool, but a `docs/TODO.md` would also work.

For GRAS we created 8 tasks:

1. Backend module (`api/gras/`)
2. Backend routes (`api/routes/gras.py`)
3. Web client + Next.js proxy (`web/lib/gras.ts`, `web/pages/api/gras/[...path].ts`)
4. `/rules` pages
5. `/alerts` list
6. `/alerts/[alertId]` (the critical page)
7. Layout / nav integration
8. Verification (tsc + lint + endpoint smoke)

Tasks were ticked off in order; each completion gate forced a verification before the next started.

**Why this matters**: it prevents the "almost done — just a few more files" trap. Task 6 was 60 % of the work; without explicit checkpoints we'd have flown past the gate and started Task 7 in a half-broken state.

---

## Phase 3 — Build with verification gates

Each task ends with **a concrete check that it works**, not "compiles cleanly".

**Backend gate**: FastAPI `TestClient` round-trip.

```python
from fastapi.testclient import TestClient
# hit every endpoint, assert status codes for happy/404/409/422 paths
```

For GRAS this caught one Pydantic Literal validation issue (422 instead of expected 400) — better to find it before the UI exists than during demo.

**Frontend gate**: `npx tsc --noEmit` then `npx next build`. The build step is non-negotiable — `tsc` alone doesn't catch all the things Mantine 9's typed components surface (e.g., `Grid gutter` prop, `RefObject<HTMLDivElement | null>` vs `<HTMLDivElement>` after React 19).

**Integration gate**: start uvicorn + `npm run dev`, curl through the proxy chain (`/api/<feature>/...` on port 3001, which proxies to API on 5000). Don't trust either side individually.

**Anti-pattern we avoided**: shipping after build success. A passing build is a license to verify, not a substitute for it. (CLAUDE.md says this explicitly: "Build success ≠ runtime success.")

---

## Phase 4 — Hand off a test checklist, not "trust me"

Before handing the feature off, write a step-by-step manual test plan.

For GRAS this is `docs/GRAS_测试清单.md` — 12 sections with checkboxes, organized by:

- Boot smoke
- API curl (10 cases including 200/404/409/422)
- Each page in turn
- URL state / refresh resilience
- Theme + breakpoints
- Coexistence with existing features (don't break Playground)
- Reverse / breakage (kill backend, request a missing entity)
- Reset / re-seed
- Mapping back to PRD §9 acceptance criteria
- A 5-minute "showcase" sub-script

**Be honest about what you can't auto-test.** When asked "how long would it take you to run all this?", the right answer is: "I can self-execute ~30 % (curl-based API checks); the visual parts require a human at a browser." Saying "I'll run it all" when half of it needs eyes on a screen is misleading.

---

## Phase 5 — Capture learnings as durable memory

The single highest-leverage habit: persist non-obvious context so the **next session** (or the next person) doesn't re-discover it.

Two layers:

- **Project-local docs** (`docs/`) — for things any teammate should see: PRDs, test checklists, postmortems.
- **Claude memory** (in our setup, `~/.claude/projects/<repo>/memory/`) — for cross-session pointers: where a runbook lives, what a known operational quirk is, what a user preference looks like.

Memories are short, indexed via a `MEMORY.md` table-of-contents file, and tagged by type (`reference` / `project` / `feedback` / `user`). Don't write narrative — write pointers and rules.

---

## Cross-cutting principles

| Principle                   | What it means in practice                                                                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Push gate**               | Never `git push` until the user types the literal word "push". "Ship it" / "go" do **not** authorize push.                                                            |
| **Commit gate**             | Never commit uninvited. When asked mid-scope, ask whether to bundle WIP or wait.                                                                                      |
| **Scope discipline**        | One commit = one logical scope. Don't stage `git add -A` (leaks `.env`, `__pycache__`, `.claude/`).                                                                   |
| **Read first**              | Read `CLAUDE.md`, `WORKFLOW.md`, the PRD, and the surrounding code **before** writing. Two failed attempts means the framing is wrong, not that you need a third try. |
| **Surface caveats loudly**  | If a feature ships with a known limitation, flag it on the hand-off — not in a footnote.                                                                              |
| **Verify with real checks** | Build success ≠ feature success. End-to-end calls, real screens, real data — every task's exit gate is a check that _uses_ the code, not just compiles it.            |

---

## Anti-patterns we explicitly avoided

- ❌ Skipping the manual test checklist by claiming the build passes. Build success doesn't catch click flows, scroll behavior, badge color, or theme regressions.
- ❌ Ticking off a task because "the function exists" rather than because it was exercised end-to-end.
- ❌ Writing a PRD that copies the external spec verbatim instead of adapting it to the in-house stack — that creates a doc that's correct on paper but never matches reality.
- ❌ Going straight from PRD into code without the explicit task list — easy to lose the gate between "almost done" and "actually done."

---

## Artifacts produced for GRAS (use as a template)

| File                                                      | Phase | Purpose                                                                |
| --------------------------------------------------------- | ----- | ---------------------------------------------------------------------- |
| `docs/PRD_GRAS_zh.md`                                     | 1     | Adapted spec — house-style PRD                                         |
| `docs/PRD_guardrail_v3_zh.md`                             | 1     | Sister PRD for the upstream guardrail rules (referenced from GRAS PRD) |
| `api/gras/`, `api/routes/gras.py`                         | 3     | Backend module + routes                                                |
| `web/lib/gras.ts`, `web/pages/api/gras/[...path].ts`      | 3     | Web client + proxy                                                     |
| `web/pages/{rules,alerts}/*.tsx`, `web/components/gras/*` | 3     | Frontend pages + shared components                                     |
| `web/components/Layout/{Navbar.tsx,nav-items.ts}`         | 3     | Layout integration                                                     |
| `docs/GRAS_测试清单.md`                                   | 4     | Manual test checklist                                                  |
| `~/.claude/projects/<repo>/memory/*.md`                   | 5     | Cross-session memory                                                   |

---

## When to invoke this loop

- New feature scoped from an external spec → Phase 1 → 5 in full
- Bug fix → skip Phases 1, 4; Phase 3 must include a regression test
- Refactor → skip Phase 1; explicit "no behavior change" verification in Phase 3
- Pure docs update → Phases 1 and 5 only

---

## One-page summary for the team chat

> Treat external specs as inputs, not blueprints — adapt to the existing stack first.
> Plan in tasks. Verify each task with a real check, not a build.
> Don't push, don't commit, without explicit OK.
> Surface caveats loudly, even when the report feels less clean.
> Hand off a test checklist; don't claim "done" because the build passed.
