# Remittance Agent — Tools Reference (v2)

All tools used by the remittance agent, grouped by workflow step.

---

## `route_to_main`

**Cross-Agent Routing (any LLM node processing user input)**

Hands off the conversation to the main graph when the user's request is out of scope for the remittance agent. Exposed to all LLM nodes that process user input.

**Input:**
```json
{
  "reason": "string"   // brief explanation of why the request is out of scope
}
```

**Output:**
```json
{
  "routed": true
}
```

> The remittance agent's state is **not** preserved across handoffs.

---

## `get_recent_transactions`

**Step 3.1 — Retrieve Transfer History**

Fetches the list of remittance transfers associated with the current user.

**Input:**
```json
{
  "user_id": "string",
  "days_lookback": "number"
}
```

**Output:**
```json
{
  "transfers": [
    {
      "transfer_id": "string",
      "amount": "number",
      "currency": "string",
      "sender_name": "string",
      "recipient_name": "string",
      "destination_country": "string",
      "status": "string",
      "created_at": "ISO8601 string",
      "estimated_delivery": "ISO8601 string"
    }
  ]
}
```

**Transfer status values:** `"Within SLA"`, `"AML Hold"`, `"SLA Breach"`, `"System Issue"`, `"Additional Information Required"`, `"Refund Delay"`, `"Pending Partner Confirmation"`

---

## `get_transfer_status`

**Step 5 — Load Transfer Details**

Fetches full details for a specific remittance transfer.

**Input:**
```json
{
  "transfer_id": "string"
}
```

**Output:**
```json
{
  "transfer_id": "string",
  "amount": "number",
  "currency": "string",
  "sender_name": "string",
  "recipient_name": "string",
  "destination_country": "string",
  "status": "string",
  "created_at": "ISO8601 string",
  "estimated_delivery": "ISO8601 string",
  "aml_channel": "string"
}
```

**Transfer status values:** `"Within SLA"`, `"AML Hold"`, `"SLA Breach"`, `"System Issue"`, `"Additional Information Required"`, `"Refund Delay"`, `"Pending Partner Confirmation"`

**AML channel values:** `"MG"`, `"BDO"`, `"IME"`

---

## `create_support_case`

**Step 4 — Create New Ticket**

Creates a new support case on behalf of the user.

**Input:**
```json
{
  "user_id": "string",
  "category": "string",       // derived from intent: "status_tracking" | "change_name" | "cancellation" | "failure_check"
  "status": "in_progress",
  "assignee": "ai_agent",
  "description": "string"    // summary derived from conversation context
}
```

**Output:**
```json
{
  "ticket_id": "string",
  "created_at": "ISO8601 string"
}
```

---

## `status_tracking`

**Step 6 — Execute: Status Tracking**

Based on the transfer details and status, returns instructions to the agent on how to respond/guide the user (e.g., guide to a URL, escalate to human, etc.). Acts as a rule engine.

**Input:**
```json
{
  "transfer_id": "string"
}
```

**Output:**
```json
{
  "transfer_id": "string",
  "agent_instruction": "string"
}
```

---

## `change_name`

**Step 6 — Execute: Name Change**

Checks if the user is allowed to change the recipient's name and returns instructions to the agent. Acts as a rule engine.

**Input:**
```json
{
  "transfer_id": "string"
}
```

**Output:**
```json
{
  "name_change_status": "string",    // "not_allowed" | "in_progress" | "allowed"
  "notes": "string",
  "agent_instruction": "string"
}
```

---

## `cancel_transfer`

**Step 6 — Execute: Cancellation**

Checks if the user is allowed to cancel the transfer and returns instructions to the agent. Acts as a rule engine.

**Input:**
```json
{
  "transfer_id": "string"
}
```

**Output:**
```json
{
  "cancellation_status": "string",   // "is_allowed" | "not_allowed" | "timeout"
  "agent_instruction": "string"
}
```

---

## `failure_remittance`

**Step 6 — Execute: Failure Check**

For failed transactions, checks the failure reasons and returns instructions to the agent. Acts as a rule engine.

**Input:**
```json
{
  "transfer_id": "string"
}
```

**Output:**
```json
{
  "failure_status": "string",        // "name_mismatch" | "partner_failure" | "timeout"
  "partner_logs": "string",          // error logs from the partner if failure_status == "partner_failure"
  "agent_instruction": "string"
}
```

---

## `append_case_note`

**Step 7 — Update Ticket Info**

Updates an existing support case with the outcome and notes from the conversation.

**Input:**
```json
{
  "ticket_id": "string",
  "status": "string",        // "resolved" | "in_progress"
  "notes": "string"          // summary of conversation outcome
}
```

**Output:**
```json
{
  "ticket_id": "string",
  "updated_at": "ISO8601 string"
}
```

---

## `handoff_to_human`

**Step 7 Case A — Escalate to Human Agent**

Escalates the conversation to a human agent when the intent operation requires human intervention. Called after `append_case_note` has recorded the conversation summary.

**Input:**
```json
{
  "ticket_id": "string",
  "transfer_id": "string",
  "reason": "string"         // why escalation is needed
}
```

**Output:**
```json
{
  "escalated": true,
  "human_agent_id": "string"
}
```
