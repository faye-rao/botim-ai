# Strategy: AI-Generated UI from a Living `web/DESIGN.md`

> Audience: botim-ai design + frontend collaborators.
> Goal: extract our existing UI conventions (code + Figma) into a single `web/DESIGN.md` complete enough that **AI agents can implement most new pages from a PRD alone**, without designer involvement on each screen.

---

## 1. What this is — and isn't

### What `DESIGN.md` _can_ do

- Make AI-generated pages **visually consistent**: colors, spacing, typography, radii, shadows all match.
- Force AI to **use existing component primitives** (`<Card withBorder>`, Mantine `Stack`/`Group`, our `<SelectableCard>`) rather than hand-rolling `<div>` + inline styles.
- Make **common page archetypes** (list, detail, two-column, form) reproducible from a template.
- Eliminate ~80 % of the repetitive UI decisions that currently need a human in the loop.

### What `DESIGN.md` _cannot_ do

- Decide when a **net-new pattern** is needed. If the next feature requires a complex visualization or a novel form interaction, `DESIGN.md` only tells the AI to use what already exists — it can't invent new primitives. A designer still has to draw those.
- Prevent **homogeneity drift**. Every AI-generated page will share a "feels right but feels samey" texture. Acceptable for an internal tool; risky for an external product surface.
- Stay correct on its own. Mantine version bumps, theme changes, and new patterns landing in code will rot it within months unless we wire in a maintenance rule (see §5).

We accept these limits because they're the cost of getting designer-free pages on most internal screens. They're not bugs in the approach — they're the shape of it.

---

## 2. Source material we already have

| Source                                                            | What it gives                                           | Status                             |
| ----------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| `web/theme.ts`                                                    | Mantine theme overrides, NavLink styles                 | thin (1 component override + font) |
| `web/pages/playground.tsx`                                        | Two-column layout, message bubbles, trace timeline rows | richest single page                |
| `web/pages/evaluation.tsx`                                        | `<SelectableCard>`, slider + pill input pattern         | strong form patterns               |
| `web/pages/analytics/sessions.tsx`                                | List page template, summary cards, drawer               | canonical list-page shape          |
| `web/pages/rules/*`, `web/pages/alerts/*` (GRAS)                  | Filter-in-URL, table → detail, badge taxonomy           | most recent house style            |
| `web/components/gras/Badges.tsx`                                  | Codified badge colour rules                             | already extracted; reusable        |
| `CLAUDE.md` §"Red lines (code)" + `WORKFLOW.md` §"The never list" | Don't-do rules                                          | already in source                  |
| Figma high-fidelity files (a few pages)                           | Designer intent for selected screens                    | partial coverage; you supply URLs  |

`DESIGN.md` is the document that **fuses these sources** and resolves their contradictions.

---

## 3. The four-phase plan

### Phase 1 — Extract the design system from existing code (Claude alone, ~60 min)

I read every page under `web/`, `theme.ts`, and the GRAS components. I produce a **draft `DESIGN.md`** organised in six sections:

```
1. Tokens
   - Colours (brand / text / border / state — extracted from real usage,
     not invented)
   - Typography (Inter, sizes 12/14/16/24, weights 400/500/600)
   - Spacing scale (Mantine defaults + observed hard-coded 8/10/12/16/20/32)
   - Radii (10/12/16)
   - Mono font (JetBrains Mono / Consolas) — when to use

2. Page templates
   - List page (modeled on analytics/sessions.tsx + /rules + /alerts)
   - Detail page (/rules/[ruleId] + /alerts/[alertId])
   - Two-column page (playground.tsx)
   - Page header = Breadcrumbs + Divider + Title/Subtitle + right-side actions

3. Component recipes (10–15, each with copy-pasteable code)
   - <Card withBorder> + Card.Section composition
   - <Table striped highlightOnHover> + clickable row + <ScrollArea>
   - <SelectableCard> (from evaluation.tsx)
   - Badge colour mapping (already codified in components/gras/Badges.tsx)
   - Message bubble (asymmetric corner radius for user/assistant)
   - Form field group (label + input + error)
   - Loading / Empty / Error tri-state

4. Layout grammar
   - Stack vs Group vs Box — which to reach for
   - When to flex 1 vs fix width
   - Responsive breakpoints (base / sm / lg)

5. Interaction patterns
   - URL-encoded filter state (rules + alerts)
   - Row click vs cell-click stopPropagation
   - Submit-then-jump-to-next vs submit-then-stay

6. Do / Don't
   - Aligned with CLAUDE.md "Frontend" red lines: no inline fetch,
     no hand-rolled styles, dual color scheme, no Tailwind, etc.
```

You receive the draft; you mark up what to keep, change, or drop. **No designer time required for this phase.**

### Phase 2 — Reconcile against Figma (~60 min, joint)

You hand over Figma URLs (or screenshots) for the high-fidelity screens that already exist. I diff Figma against the Phase 1 draft and produce **`DESIGN.md` v1** with three explicit annotations:

- **Figma-only** items: tokens / components Figma shows that the codebase doesn't have yet → flagged as "needs to be added to `theme.ts` / new primitive."
- **Code-only** items: patterns the codebase uses that Figma never reflects → flagged as "legacy, decide whether to keep or deprecate."
- **Provenance per token** — every colour, spacing value, and component recipe carries a tag like _"from `evaluation.tsx`"_ / _"from Figma 'Dashboard v2'"_ / _"team convention"_ so future readers know whether to trust it.

### Phase 3 — Pilot: AI generates a new page from PRD only (~2–3 h)

This is the **only honest test** of whether `DESIGN.md` works.

1. You pick a not-yet-built feature with light-but-representative scope (a notification list, an export-history page, a small dashboard tile — whatever).
2. You write a PRD-style description in 5–10 lines.
3. AI reads **only that PRD + `DESIGN.md` v1**. No Figma reference, no design questions.
4. AI implements the page; build, type-check, dev server.
5. You open it in the browser and grade where AI matched the system vs. went freelance.

If the pilot fails badly, `DESIGN.md` v1 isn't ready. If it gets ~80 % right, we have a working artefact and graduate to Phase 4.

### Phase 4 — Iterate from pilot findings (~30 min per pass)

For every gap the pilot exposed:

- **Uncovered case** → add a new section.
- **Covered but AI didn't follow** → reword, raise to "must," add a code example.
- **Covered wrong** → fix.

Two or three pilot iterations typically gets `DESIGN.md` to "designer-free for ~80 % of new internal pages."

---

## 4. What we need from the team to start

Just two answers:

1. **Which page is the pilot?**
   Bias toward: simple feature, visually-representative archetype (list, detail, or simple form). Avoid `/playground` — it's our most complex page (SSE + LiveKit + Mermaid) and would smuggle too many variables into the experiment.

2. **Which existing pages have Figma high-fidelity designs?**
   Just a list of names. URLs come later in Phase 2. We need the list now to estimate Phase 2 effort.

That's it for kickoff. Phase 1 starts the moment those are answered.

---

## 5. The non-negotiable maintenance rule

Without this rule, `DESIGN.md` rots in three months and the whole exercise was waste.

> **Any PR that modifies `web/theme.ts`, adds a file under `web/components/`, or invents a new visual pattern in a page — must update `web/DESIGN.md` in the same PR.**

This belongs in `CLAUDE.md` (or `WORKFLOW.md` §"Frontend") as a hard rule, alongside "no inline fetch" and "no hand-rolled styles." Pre-commit can grep for `theme.ts`/`components/` changes and warn if `DESIGN.md` wasn't touched.

---

## 6. Known failure modes

| Failure                                                                    | Mitigation                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| AI generates pages that pass all rules but feel sterile                    | Reserve designer review for **net-new visual concepts**; let AI handle CRUD-y pages alone. Don't try to make `DESIGN.md` produce art. |
| `DESIGN.md` over time becomes long enough that AI can't hold it in context | Cap at ~600 lines. If it grows beyond, split into `DESIGN.md` (canonical patterns) + `DESIGN_examples/` (extended snippets).          |
| Mantine major version upgrade breaks half the recipes                      | Treat `DESIGN.md` updates as part of the upgrade PR. Pin the Mantine version in the doc's header.                                     |
| Two team members modify `DESIGN.md` in parallel and contradict each other  | Doc has a single owner per quarter. Conflict-of-interpretation goes to that owner.                                                    |
| Figma changes; `DESIGN.md` doesn't                                         | Phase 2 reconciliation is repeated quarterly, not one-off.                                                                            |

---

## 7. TL;DR for the team chat

> We're going to write `web/DESIGN.md` by extracting patterns from existing pages + reconciling with Figma. Phase 1 (AI surveys the code, produces a draft) is automated. Phase 2 (Figma diff) needs your URLs. Phase 3 is a real pilot — AI builds a new page from PRD + `DESIGN.md` only, and we grade the result. After two or three iterations, ~80 % of new internal pages won't need designer involvement per-screen anymore. The rule that keeps it alive: any PR touching theme/components updates `DESIGN.md` in the same commit. Honest limits: it can enforce consistency, not invent new patterns; it works for internal tools, less so for external product surfaces.

---

## 8. Tell-me-when-ready

Reply with:

- Pilot page choice
- List of pages currently on Figma

I start Phase 1 immediately and have a `DESIGN.md` draft within an hour.
