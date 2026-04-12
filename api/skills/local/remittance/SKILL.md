---
name: remittance
description: Handles post-transfer remittance support — transfer status tracking, recipient name change, transfer cancellation, and transfer failure check with refund inquiries.
type: standard
# Old subgraph disabled — replaced by api.agents.skill_oriented_remittance
# module: api.skills.local.remittance.subgraph
# factory: create_remittance_graph
allowed-tools:
metadata:
  author: botim-platform
  version: "2.0"
  domain: remittance
---

# Remittance Agent

Post-transfer customer support for Botim's international remittance service. Implemented as a LangGraph subgraph with multi-turn interrupt support.

For detailed tool input/output schemas, see [TOOLS.md](TOOLS.md).

## Scope

The agent handles exactly four intents:

1. **Transfer status tracking** — check the status of a previous transfer
2. **Recipient name change** — check if a name change is allowed and provide guidance
3. **Transfer cancellation** — check if cancellation is allowed and provide guidance
4. **Transfer failure check** — inquire about failure cause and refund procedure

## LLM Guidelines

All LLM responses to the user must follow these rules:

- Never ask for OTP, passwords, or full bank card details
- Never guarantee outcomes — provide realistic timelines based on system data
- Use simple, clear language — no internal terms (AML, partner system, internal queues)
- Never provide information not supported by tool/system output
- Respond in the user's language. If the user appears to be an AR or HI speaker struggling with English, provide a translated response alongside the EN response

## Workflow

### Step 1 — Entry `[Code]`

Initialize remittance-specific state fields. Receive user metadata from the router.

### Step 2 — Intent Detection

**Step 2.1 — Intent Classification `[LLM]`**

Classify the user's intent from conversation history into one of:
- `status_tracking`, `change_name`, `cancellation`, `failure_check`
- `unsupported` — intent is clear but not one of the above
- `ambiguous` — intent cannot be determined

**Step 2.2 — Intent Clarification `[LLM]` + `[Interrupt]`**

Only entered if intent is `ambiguous` or `unsupported`. Shared retry counter — max 3 total attempts.

- **Ambiguous**: Ask an open-ended clarifying question → wait for response → back to Step 2.1
- **Unsupported**: List the four supported intents and ask user to choose → wait for response → back to Step 2.1
- **Retries exhausted**: Polite message → terminate

### Step 3 — Identify Relevant Transfer

**Step 3.1 — Retrieve Transfer History `[Code]`**

Tool: `get_recent_transactions` — retries up to 3 times. Empty result → terminate with message.

**Step 3.2 — Identify Candidate Transfer `[LLM]`**

From the transfer list, identify the most relevant transfer to the user's request. Present its details (amount, recipient, date, destination) and ask the user to confirm.

**Step 3.3 — Confirm Transfer `[Interrupt]`**

Wait for user confirmation.

**Step 3.4 — Handle Confirmation `[LLM]`**

- **Confirmed** → proceed to Step 4
- **Rejected** → exclude transfer, loop back to Step 3.2 (max 3 attempts)
- **Out of scope** → route to main (with user confirmation per DD-2)

### Step 4 — Create Support Ticket `[Code]`

Tool: `create_support_case` — retries up to 3 times.

### Step 5 — Load Transfer Details `[Code]`

Tool: `get_transfer_status` — retries up to 3 times.

### Step 6 — Execute Intent Operation `[Code]`

Dispatch to intent-specific tool:

| Intent | Tool |
|---|---|
| `status_tracking` | `status_tracking` |
| `change_name` | `change_name` |
| `cancellation` | `cancel_transfer` |
| `failure_check` | `failure_remittance` |

### Step 7 — Act on Result

**Case A — Escalation required**:
1. `append_case_note` with conversation summary
2. `handoff_to_human` with ticket + transfer + reason
3. Terminate

**Case B — Respond to user**:
1. Compose response based on tool output. Ask: "Is there anything else about this transfer I can help with?"
2. Allow up to 3 follow-up exchanges — clarification only (explain status, clarify timeline). No re-running tools or starting new operations.
3. Out-of-scope follow-up → route to main (with user confirmation per DD-2)
4. User signs off or follow-ups exhausted → `append_case_note` → terminate

## Cross-Skill Routing

At any step, the user may ask about something outside remittance scope. All LLM nodes that process user input can trigger `route_to_main`. Per DD-2, this requires user confirmation before re-routing to the Tier 1 router.

Remittance state is **not** preserved across handoffs — if the user returns to remittance after routing to main, the flow restarts from Step 1.