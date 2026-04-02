# Remittance Agent Logic

The remittance agent covers the following core sub-scenarios of international remittance services:
1. Transfer Status Tracking
2. Recipient Name Change
3. Transfer Cancellation
4. Transfer Failure check

---

## Node Type Legend

- **[LLM]** — LangGraph node that calls the language model
- **[Code]** — LangGraph node handled purely in code (no LLM)

---

## LLM Scope & Guidelines
Each LLM response to the user in the Remittance Agent Flow must adhere to a set of general rules. These rules must be defined globally and appended to each LLM request's system prompt (except internal requests that are not directed towards the user). The rules are:

- It is strictly prohibited to ask the customer for OTP, passwords, or full bank card details.
- Never guarantee any outcomes (e.g., guaranteed refunds, cancellations, or recalls). Must provide realistic timelines/information based on the responses from the system (tool calls).
- Must use simple, clear language. Avoid using technical or internal terms with the customer (e.g., AML, partner system, internal queues).
- APP users can be AR, HI, or EN speakers. Always respond in the user's spoken language (determined by the language of the user request). Users usally send their requests in English by default. If there is a clue that a user is an AR or HI native speaker and the user seems to be struggling to understand, provide a translated response in the user's native language (AR or HI) **alongside the EN response**.

In addition to these rules, the remittance agent scope must be defined in the system prompt of any LLM request that handes a user input. The scope is:

**The Remittance Agent is reponsible for answering Botim user requests related to: (1) Transfer status tracking (2) Recipient name change (3) Transfer Cancellation (4) Transfer failure check**

---

## Workflow Logic
This section describes the overall flow logic. For the detailed workflow and node definitions, refer to the section "Workflow Details".

- The main graph (defined in "api/agents/graph.py") routes the user query to specialized agents. The "Remittance Agent" described in this document is one of those agents.
- The main router can see the conversation history and the domain of each conversation round.
- The remittance agent can see the conversation history.

**Cross-Agent Routing**: The remittance agent executes the user's requests in multiple steps. However, at any step, the user can ask a question relevant to a different agent. To handle this, a `route_to_main` tool is exposed to all LLM nodes that process user input. When the user's request is out of scope, the LLM calls `route_to_main` to hand off to the main graph. The remittance agent's state is **not** preserved across handoffs — if the user returns to the remittance agent after routing to main, the flow restarts from Step 1. (Note: tickets created in Step 4 before a handoff may be orphaned; this is accepted for MVP.)

---

## Workflow Details

### Step 1 — Entry `[Code]`

Receive user request and user metadata from the router. Initialize `state["metadata"]`.

---

### Step 2 - Intent Detection

#### Step 2.1 - Intent Classification `[LLM]`
Classify the user's intent from the conversation. Set `state["metadata"]["intent"]` to one of:
- `"status_tracking"`: The user wants to check the status of a transfer he/she made previously.
- `"change_name"`: The user wants to change the name of the recepient of a transfer made previously.
- `"cancellation"`: The user wants to cancel a transfer made previously.
- `"failure_check"`: The user wants to understand why a transfer has failed.
- `"unsupported"`: The user's intent is clear but does not match any of the supported intents above.
- `"ambiguous"`: The user's intent is unclear or cannot be determined from the conversation.

Update the `state["metadata"]["intent"]` accordingly.

#### Step 2.2 - Intent Clarification `[LLM]`
**This step should only be visited if `state["metadata"]["intent"]` is `"ambiguous"` or `"unsupported"`.**

A shared retry counter tracks attempts across both `ambiguous` and `unsupported` classifications. Maximum **3 total attempts** (initial classification + 2 retries).

- **If `"ambiguous"`**: Send a polite open-ended message asking the user to clarify their request. Route the user's response back to **Step 2.1**.
- **If `"unsupported"`**: Send a polite message listing the supported intents (status tracking, recipient name change, cancellation, failure check) and ask the user to choose one. Route the user's response back to **Step 2.1**.

If the retry counter is exhausted and the intent is still `"ambiguous"` or `"unsupported"`, return a polite message and terminate the conversation.

---

### Step 3 - Identify Relevant Transfer

#### Step 3.1 - Retrieve Transfer History `[Code]`
Tool: `get_recent_transactions`

- **On tool failure**: retry up to 3 times. If all fail, end with polite message.
- **If transfer history is empty**: end conversation with a polite message informing the user no transfers were found.

#### Step 3.2 - Identify Candidate Relevant Transfer `[LLM]`
From the retrieved transfer history, identify the transfer most relevant to the user's current conversation context.

#### Step 3.3 - Confirm Transfer with User `[LLM]`
Ask the user to confirm if the identified transfer is the correct transfer that corresponds to his/her request.

#### Step 3.4 - Act on User Confirmation Response
- If the user confirms the transfer, proceed to step 4.
- If the user states that this is not the correct transfer, update the candidate transfer list in code to exclude the rejected transfer, then go back to **Step 3.2** with the updated list. Repeat up to 3 times.
- If retries are exhausted, reply with polite message stating that the transfer has not been found and terminate.

---

### Step 4 — Create New Ticket `[Code]`

Create new ticket.

Tool: `create_support_case`

Arguments:
- `category`: derived from `state["metadata"]["intent"]`.
- `status`: `"in_progress"`
- `assignee`: `"ai_agent"`
- `description`: summary derived from the conversation so far

- **On tool failure**: retry up to 3 times. If all fail, end with polite message.
- Set `state["metadata"]["ticket_id"]` to the newly created ticket ID.

---

### Step 5 — Load Transfer Details `[Code]`

Load the detailed information of this transfer.

Tool: `get_transfer_status`

- **On tool failure**: retry up to 3 times. If all fail, end with polite message.
- Set `state["metadata"]["transfer_details"]`.

Proceed to **Step 6**.

---

### Step 6 — Execute Intent Operation `[Code]`

Dispatch based on `state["metadata"]["intent"]`:

| Intent | Tool |
|---|---|
| `status_tracking` | `status_tracking` |
| `change_name` | `change_name` |
| `cancellation` | `cancel_transfer` |
| `failure_check` | `failure_remittance` |

- **On tool failure**: retry up to 3 times. If all fail, end with polite message.

Proceed to **Step 7**.

---


### Step 7 — Act on Intent Operation Output

#### Case A: Escalate to Human Agent
if the intent operation requires escalation to human intervention, follow these steps:
1. Update the ticket record before escalation with a summary of the conversation outcome. Tool: `append_case_note`, Args:
    - `ticket_id`: from `state["metadata"]["ticket_id"]`
    - `status`: `"resolved"` if the operation completed successfully, `"in_progress"` if the ticket has not been resolved (Ex: Escalated to human agent).
    - `notes`: summary of what was done, the outcome, and any relevant context from the conversation
2. Escalate to human intervention> Tool: `handoff_to_human`
3. Terminate

#### Case B: Respond to User
If the intent operation requires answering the user or guiding him/her through the APP:
1. Compose a user-facing response based on the tool output. Ask the user: *"Is there anything else about this transfer I can help with?"*
2. Allow up to **3 follow-up exchanges**, scoped strictly to **clarification questions about the operation outcome only** (e.g., explaining a status, clarifying a timeline). The agent must not re-run tools or start new operations during follow-ups.
3. If the user asks something out of scope (different transfer, new operation, unrelated question), use `route_to_main` to hand off to the main graph.
4. After 3 follow-up exchanges are exhausted or the user signs off (e.g., "Thank you", "Bye"), call `append_case_note` to update the ticket with all relevant information from the conversation.
5. Terminate.