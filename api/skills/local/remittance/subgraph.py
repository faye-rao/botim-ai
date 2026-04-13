"""
Remittance Agent — LangGraph subgraph (v2).

Handles: status tracking, recipient name change, cancellation, failure check.
Designed to be compiled independently and wired into the main graph as a node.

Usage:
    graph = create_remittance_graph().compile(checkpointer=...)
"""

from __future__ import annotations

import json
import os
from typing import Annotated, Any, Dict, List, Optional
from datetime import datetime

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from langgraph.graph import END, StateGraph
from langgraph.graph.message import add_messages
from langgraph.config import get_stream_writer
from langgraph.types import interrupt
from typing_extensions import TypedDict

from api.agents.state import AgentState, get_channel_guidelines
from api.agents.routing import (
    ROUTE_TO_MAIN,
    check_route_to_main,
    route_to_main_node,
)
from api.skills.local.remittance.scripts.mock_tools_old import (
    append_case_note,
    cancel_transfer,
    change_name,
    create_support_case,
    failure_remittance,
    get_recent_transactions,
    get_transfer_status,
    handoff_to_human,
    status_tracking,
)

# ────────────────────────────────────────────────────────────────────────────
# Constants
# ────────────────────────────────────────────────────────────────────────────

MAX_INTENT_ATTEMPTS = 3
MAX_TRANSFER_CONFIRM_ATTEMPTS = 3
MAX_FOLLOW_UPS = 3
MAX_TOOL_RETRIES = 3

REMITTANCE_SCOPE = (
    "You are a customer support agent for Botim's remittance service. "
    "You help users with:\n"
    "1. Transfer status tracking: Track the status of a previous transfer\n"
    "2. Recipient name change: Check if a recipient name change is allowed and get relevant guidance\n"
    "3. Transfer cancellation: Check if a cancellation is allowed and get relevant guidance\n"
    "4. Transfer failure check: Inquire about the cause of a failed transfer and about its refund procedure\n"
)

LLM_GUIDELINES = (
    "Rules:\n"
    "- Never ask for OTP, passwords, or full bank card details.\n"
    "- Never guarantee outcomes. Provide realistic timelines based on system information.\n"
    "- Use simple, clear language. No internal terms (AML, partner system, etc.).\n"
    "- Never provide information that is not supported by information provided to you in context.\n"
    "- Respond in the user's language. If the user appears to be an AR or HI speaker "
    "struggling with English, provide a translated response alongside the EN response to help the user understand better.\n"
    
)

INTENT_TOOL_MAP = {
    "status_tracking": status_tracking,
    "change_name": change_name,
    "cancellation": cancel_transfer,
    "failure_check": failure_remittance,
}

VALID_INTENTS = {
    "status_tracking",
    "change_name",
    "cancellation",
    "failure_check",
    "unsupported",
    "ambiguous",
}

SUPPORTED_INTENTS = {"status_tracking", "change_name", "cancellation", "failure_check"}



# ────────────────────────────────────────────────────────────────────────────
# LLM helper
# ────────────────────────────────────────────────────────────────────────────


def _get_llm() -> ChatOpenAI:
    return ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )


# ────────────────────────────────────────────────────────────────────────────
# State
# ────────────────────────────────────────────────────────────────────────────


class RemittanceState(AgentState):
    """Extends AgentState with remittance-specific fields."""

    # --- remittance-specific ---
    intent: Optional[str]
    intent_clarification_count: int
    transfer_candidates: Optional[List[Dict[str, Any]]]
    excluded_transfer_ids: List[str]
    presented_transfer_id: Optional[str]
    selected_transfer_id: Optional[str]
    transfer_confirmation_count: int
    ticket_id: Optional[str]
    transfer_details: Optional[Dict[str, Any]]
    intent_result: Optional[Dict[str, Any]]
    follow_up_count: int
    error_message: Optional[str]


# ────────────────────────────────────────────────────────────────────────────
# Utility: retry wrapper for code-only tool calls
# ────────────────────────────────────────────────────────────────────────────


def _censor_transfer(transfer: Dict[str, Any]) -> Dict[str, Any]:
    """Return a copy of *transfer* with sensitive fields masked."""
    censored = dict(transfer)
    tid = censored.get("transfer_id", "")
    if len(tid) > 5:
        censored["transfer_id"] = tid[:5] + "***"
    elif tid:
        censored["transfer_id"] = tid[0] + "***"
    name = censored.get("recipient_name", "")
    if name:
        parts = name.split()
        censored["recipient_name"] = " ".join(
            p[0] + "*" * (len(p) - 1) for p in parts
        )
    return censored


def _censor_transfers(transfers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Censor a list of transfer dicts."""
    # censored_transfers = [_censor_transfer(t) for t in transfers]
    censored_transfers = transfers
    return transfers


def get_most_relevant_transfer(
    transfers: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Pick the single transfer most relevant to the user's request.

    Current heuristic: most recently created transfer. Intended to evolve —
    future iterations may add keyword matching against the conversation,
    LLM-based scoring, etc.
    """
    if not transfers:
        return None
    return max(transfers, key=lambda t: t.get("created_at", ""))


def _invoke_with_retries(tool_fn, args: dict, *, retries: int = MAX_TOOL_RETRIES):
    """Call *tool_fn* up to *retries* times, returning the result or raising."""
    last_exc: Exception | None = None
    for _ in range(retries):
        try:
            return tool_fn.invoke(args)
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
    raise last_exc  # type: ignore[misc]




def _format_conversation(messages: list[AnyMessage], last_n: int | None = None) -> str:
    """Format messages as a readable transcript for embedding in a prompt.

    Args:
        messages: The conversation messages to format.
        last_n: If set, only include the last *n* messages.
    """
    msgs = messages if last_n is None else messages[-last_n:]
    lines: list[str] = []
    for msg in msgs:
        role = getattr(msg, "type", "unknown")
        content = msg.content if isinstance(msg.content, str) else str(msg.content)
        if role == "human":
            lines.append(f"User: {content}")
        elif role == "ai":
            lines.append(f"Assistant: {content}")
        else:
            lines.append(f"{role.capitalize()}: {content}")
    return "\n".join(lines)


# ────────────────────────────────────────────────────────────────────────────
# Shared helpers
# ────────────────────────────────────────────────────────────────────────────


async def _summarize_and_append_note(state: RemittanceState, status: str) -> str:
    """Summarize the conversation and append it as a case note. Returns the summary."""
    system = (
        "Summarize this remittance support conversation in 2-3 sentences for a "
        "support ticket note. Include the intent, transfer ID, and outcome."
    )
    llm = _get_llm()
    summary_response = await llm.ainvoke(
        [SystemMessage(content=system)] + state["messages"],
        config={"tags": ["internal"]},
    )
    summary = summary_response.content
    append_case_note.invoke(
        {
            "ticket_id": state["ticket_id"],
            "status": status,
            "notes": summary,
        }
    )
    return summary


# ────────────────────────────────────────────────────────────────────────────
# Nodes
# ────────────────────────────────────────────────────────────────────────────

# Step 1 — Entry [Code] ──────────────────────────────────────────────────────


async def entry_node(state: RemittanceState) -> dict:
    """Initialize remittance-specific state fields."""
    return {
        "intent": None,
        "intent_clarification_count": 0,
        "transfer_candidates": None,
        "excluded_transfer_ids": [],
        "presented_transfer_id": None,
        "selected_transfer_id": None,
        "transfer_confirmation_count": 0,
        "ticket_id": None,
        "transfer_details": None,
        "intent_result": None,
        "follow_up_count": 0,
        "error_message": None,
    }


# Step 2.1 — Intent Classification [LLM] ─────────────────────────────────────


async def intent_classification(state: RemittanceState) -> dict:
    """Classify the user's intent from the conversation history."""
    conversation = _format_conversation(state["messages"])

    system = (
        "You are an expert intent classifier for a remittance support system.\n\n"
        f"Here is the conversation so far:\n<conversation>\n{conversation}\n</conversation>\n\n"
        "Based on the conversation above, classify the user's intent into exactly one of:\n"
        '- "status_tracking": user wants to check status of a previous transfer\n'
        '- "change_name": user wants to change recipient name on a previous transfer\n'
        '- "cancellation": user wants to cancel a previous transfer\n'
        '- "failure_check": user wants to understand why a transfer failed or inquire about the refund of a failed transfer\n'
        '- "unsupported": intent is clear but not one of the above\n'
        '- "ambiguous": intent is unclear\n'
    )

    llm = _get_llm()
    response = await llm.ainvoke(
        [
            SystemMessage(content=system),
            HumanMessage(content="Classify the user's intent. Respond with ONLY the intent label, nothing else."),
        ],
        config={"tags": ["internal"]},
    )

    intent = response.content.strip().lower().strip('"')
    if intent not in VALID_INTENTS:
        intent = "ambiguous"

    writer = get_stream_writer()
    writer({"type": "node_output", "node": "intent_classification", "content": f"User intent identified as {intent}"})

    return {
        "intent": intent,
        "intent_clarification_count": state.get("intent_clarification_count", 0) + 1,
    }


# Step 2.2a — Intent Clarification Response [LLM] ────────────────────────────


async def intent_clarification_respond(state: RemittanceState) -> dict:
    """Generate a clarification message for the user."""
    intent = state["intent"]
    if intent == "ambiguous":
        task = (
            "The user's intent is unclear. Send a polite open-ended message asking "
            "them to clarify what they need help with regarding their remittance transfer."
        )
    else:  # unsupported
        task = (
            "The user's request is not supported. Send a polite message listing what "
            "you CAN help with (transfer status tracking, recipient name change, "
            "transfer cancellation, transfer failure check) and ask them to choose one."
        )

    system = f"{REMITTANCE_SCOPE}\n{LLM_GUIDELINES}\n{get_channel_guidelines(state)}\n{task}"
    llm = _get_llm()
    response = await llm.ainvoke(
        [SystemMessage(content=system)] + state["messages"],
        config={"tags": ["chat"]},
    )

    return {"messages": [response]}


# Step 2.2b — Intent Clarification Wait [interrupt] ──────────────────────────


async def intent_clarification_wait(state: RemittanceState) -> dict:
    """Pause for the user's clarification response."""
    last_msg = state["messages"][-1]
    user_response = interrupt({"message": last_msg.content, "type": "clarification"})
    return {"messages": user_response["messages"]}


# Step 3.1 — Retrieve Transfer History [Code] ─────────────────────────────────


async def fetch_transfers(state: RemittanceState) -> dict:
    """Call get_recent_transactions with retries."""
    writer = get_stream_writer()
    user_id = state.get("metadata", {}).get("user_id", "")
    try:
        result = _invoke_with_retries(
            get_recent_transactions,
            {"user_id": user_id, "days_lookback": 30},
        )
        transfers = result.get("transfers", [])
        if not transfers:
            writer({"type": "node_output", "node": "fetch_transfers", "content": "No recent transfers found"})
            return {
                "transfer_candidates": [],
                "error_message": (
                    "We could not find any recent transfers associated with your account. "
                ),
            }
        writer({"type": "node_output", "node": "fetch_transfers", "content": f"Retrieved {len(transfers)} recent transfer(s)"})
        return {"transfer_candidates": transfers}
    except Exception:
        writer({"type": "node_output", "node": "fetch_transfers", "content": "Failed to retrieve transfer history"})
        return {
            "error_message": (
                "We were unable to retrieve your transfer history at this time. "
                "Please try again later."
            ),
        }


# Step 3.2a — Identify Candidate Transfer [LLM] ─────────────────────────────


async def identify_transfer_respond(state: RemittanceState) -> dict:
    """Present the most relevant transfer to the user."""

    candidates = state.get("transfer_candidates") or []
    excluded = state.get("excluded_transfer_ids") or []
    filtered = [t for t in candidates if t["transfer_id"] not in excluded]

    writer = get_stream_writer()

    if not filtered:
        writer({"type": "node_output", "node": "identify_transfer_respond", "content": "No matching transfers found after exclusions"})
        return {
            "error_message": (
                "We were unable to match your request to any of your recent transfers. "
                "Please contact us again with more details."
            ),
        }

    chosen = get_most_relevant_transfer(filtered)
    # censored_chosen = _censor_transfer(chosen)
    censored_chosen = chosen

    writer({
        "type": "node_output",
        "node": "identify_transfer_respond",
        "content": f"Presenting transfer {chosen['transfer_id']} to user ({len(filtered)} candidate(s) remaining)",
    })

    writer({
        "type": "transfer_card",
        "card_data": {
            "amountCurrency": chosen.get("currency", ""),
            "amount": f"{chosen.get('amount', ''):.2f}",
            "status": chosen.get("status", ""),
            "recipientName": censored_chosen.get("recipient_name", ""),
            "country": chosen.get("destination_country", ""),
            "orderNo": chosen.get("transfer_id", ""),
            "paidTime": str(chosen.get("created_at", "")),
        },
    })

    system = (
        f"{REMITTANCE_SCOPE}\n{LLM_GUIDELINES}\n{get_channel_guidelines(state)}\n"
        f"The current date is {datetime.now().strftime('%Y-%m-%d')}.\n\n"
        "A transfer has been pre-selected as the most likely match for the user's request, "
        "and a detailed card is already being shown to the user alongside your message. "
        "Ask the user a brief, natural-language question to confirm whether this is the "
        "transfer they want help with. Mention only basic info (e.g., recipient, amount, or "
        "approximate date) — do not repeat all the card details and do not include the transfer ID.\n\n"
        f"Selected transfer (masked, for your reference):\n{json.dumps(censored_chosen, indent=2, default=str)}"
    )

    llm = _get_llm()
    response = await llm.ainvoke(
        [SystemMessage(content=system)] + state["messages"],
        config={"tags": ["chat"]},
    )

    if check_route_to_main(response):
        return {"messages": [response], "error_message": ROUTE_TO_MAIN}

    return {"messages": [response], "presented_transfer_id": chosen["transfer_id"]}


# Step 3.2b — Wait for Transfer Confirmation [interrupt] ─────────────────────


async def identify_transfer_wait(state: RemittanceState) -> dict:
    """Pause for user confirmation of the presented transfer."""
    last_msg = state["messages"][-1]
    user_response = interrupt({"message": last_msg.content, "type": "transfer_confirmation"})
    return {
        "messages": user_response["messages"],
        "transfer_confirmation_count": state.get("transfer_confirmation_count", 0) + 1,
    }


# Step 3.4 — Handle User Confirmation [LLM] ──────────────────────────────────


async def handle_confirmation(state: RemittanceState) -> dict:
    """Classify the user's response as confirmed / rejected / out_of_scope."""
    conversation = _format_conversation(state["messages"], last_n=4)

    system = (
        "You are an expert classifier for a remittance support system.\n\n"
        f"Here is the recent conversation:\n<conversation>\n{conversation}\n</conversation>\n\n"
        "The assistant presented a transfer to the user and asked for confirmation. "
        "Based on the user's latest message, classify their response into one of:\n"
        '- "confirmed": the user agrees this is the correct transfer or chooses one of the listed transfers\n'
        '- "rejected": the user says this is NOT the correct transfer or does not identify a transfer\n'
        '- "out_of_scope": the user is asking about something unrelated to remittance\n'
    )

    llm = _get_llm()
    response = await llm.ainvoke(
        [
            SystemMessage(content=system),
            HumanMessage(content="Classify the user's response. Respond with ONLY the label, nothing else."),
        ],
        config={"tags": ["internal"]},
    )
    answer = response.content.strip().lower()

    presented_id = state.get("presented_transfer_id")
    excluded = state.get("excluded_transfer_ids") or []

    writer = get_stream_writer()

    if "confirmed" in answer:
        writer({"type": "node_output", "node": "handle_confirmation", "content": "User confirmed the transfer"})
        return {"selected_transfer_id": presented_id}

    if "rejected" in answer:
        new_excluded = list(excluded) + ([presented_id] if presented_id else [])
        writer({"type": "node_output", "node": "handle_confirmation", "content": "User rejected the presented transfer"})
        return {
            "excluded_transfer_ids": new_excluded,
            "selected_transfer_id": None,
            "presented_transfer_id": None,
        }

    # out_of_scope
    writer({"type": "node_output", "node": "handle_confirmation", "content": "User request is out of scope"})
    return {"error_message": ROUTE_TO_MAIN}


# Step 4 — Create New Ticket [Code] ───────────────────────────────────────────


async def create_ticket(state: RemittanceState) -> dict:
    """Create a support case for this interaction."""
    writer = get_stream_writer()
    user_id = state.get("metadata", {}).get("user_id", "")
    intent = state["intent"]
    transfer_id = state["selected_transfer_id"]
    try:
        result = _invoke_with_retries(
            create_support_case,
            {
                "user_id": user_id,
                "category": intent,
                "status": "in_progress",
                "assignee": "ai_agent",
                "description": f"User request: {intent} for transfer {transfer_id}",
            },
        )
        writer({"type": "node_output", "node": "create_ticket", "content": f"Support ticket created: {result['ticket_id']}"})
        return {"ticket_id": result["ticket_id"]}
    except Exception:
        writer({"type": "node_output", "node": "create_ticket", "content": "Failed to create support ticket"})
        return {
            "error_message": (
                "We were unable to create a support ticket at this time. "
                "Please try again later."
            ),
        }


# Step 5 — Load Transfer Details [Code] ───────────────────────────────────────


async def load_transfer_details(state: RemittanceState) -> dict:
    """Fetch full details for the selected transfer."""
    writer = get_stream_writer()
    transfer_id = state["selected_transfer_id"]
    try:
        result = _invoke_with_retries(
            get_transfer_status,
            {"transfer_id": transfer_id},
        )
        writer({"type": "node_output", "node": "load_transfer_details", "content": "Transfer details loaded"})
        return {"transfer_details": result}
    except Exception:
        writer({"type": "node_output", "node": "load_transfer_details", "content": "Failed to load transfer details"})
        return {
            "error_message": (
                "We were unable to load the transfer details at this time. "
                "Please try again later."
            ),
        }


# Step 6 — Execute Intent Operation [Code] ────────────────────────────────────


async def execute_intent(state: RemittanceState) -> dict:
    """Dispatch to the intent-specific tool."""
    writer = get_stream_writer()
    intent = state["intent"]
    tool_fn = INTENT_TOOL_MAP.get(intent)
    if tool_fn is None:
        writer({"type": "node_output", "node": "execute_intent", "content": f"No operation available for intent: {intent}"})
        return {"error_message": f"No operation available for intent: {intent}"}

    transfer_id = state["selected_transfer_id"]
    try:
        result = _invoke_with_retries(tool_fn, {"transfer_id": transfer_id})
        escalation = " — requires escalation" if result.get("requires_escalation") else ""
        writer({"type": "node_output", "node": "execute_intent", "content": f"{intent} operation completed{escalation}"})
        if result.get("url"):
            writer({"type": "jumplink", "url": result["url"], "linktype": intent})
        return {"intent_result": result}
    except Exception:
        writer({"type": "node_output", "node": "execute_intent", "content": f"Failed to execute {intent} operation"})
        return {
            "error_message": (
                "We were unable to process your request at this time. "
                "Please try again later."
            ),
        }


# Step 7 Case A — Escalate [Code] ─────────────────────────────────────────────


async def escalate_node(state: RemittanceState) -> dict:
    """Summarize the case and hand off to a human agent."""
    writer = get_stream_writer()
    ticket_id = state["ticket_id"]
    transfer_id = state["selected_transfer_id"]
    instruction = (state.get("intent_result") or {}).get("agent_instruction", "")

    summary = await _summarize_and_append_note(state, status="in_progress")

    ticket_data = {
        "ticketId": ticket_id,
        "status": "In Progress",
        "summary": summary,
        "category": state["current_domain"],
        "issue": state["intent"],
        "createdTime": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    }
    writer({"type": "ticket_info", "ticket_data": ticket_data})

    writer({"type": "node_output", "node": "escalate_node", "content": "Case escalated to human agent"})
    handoff_to_human.invoke(
        {
            "ticket_id": ticket_id,
            "transfer_id": transfer_id,
            "reason": instruction,
        }
    )

    system = (
        f"{REMITTANCE_SCOPE}\n{LLM_GUIDELINES}\n{get_channel_guidelines(state)}\n"
        "The user's case has been escalated to a human specialist. "
        "Compose a brief, friendly message letting the user know that a specialist "
        "will follow up with them shortly and that they should wait for their case "
        "to be resolved. Do NOT mention any ticket IDs or reference numbers."
    )
    llm = _get_llm()
    response = await llm.ainvoke(
        [SystemMessage(content=system)] + state["messages"],
        config={"tags": ["chat"]},
    )

    writer({"type": "satisfaction"})
    return {"messages": [response]}


# Step 7 Case B-1 — Respond to User [LLM] ────────────────────────────────────


async def respond_to_user_respond(state: RemittanceState) -> dict:
    """Compose a user-facing response."""
    intent_result = state.get("intent_result") or {}
    transfer_details = state.get("transfer_details") or {}
    follow_up_count = state.get("follow_up_count", 0)

    if follow_up_count == 0:
        # censored_details = _censor_transfer(transfer_details) if transfer_details else {}
        censored_details = transfer_details
        context = (
            f"Transfer details:\n{json.dumps(censored_details, indent=2, default=str)}\n\n"
            f"Operation result:\n{json.dumps(intent_result, indent=2, default=str)}"
        )
        task = (
            "Based on the operation result below, compose a helpful response to the user. "
            "Follow the agent_instruction from the operation result.\n"
            'End with: "Is there anything else about this transfer I can help with?"\n\n'
            f"{context}"
        )
    else:
        task = (
            "The user has a follow-up question about the previous operation result. "
            "Answer ONLY clarification questions about the outcome (explain status, "
            "clarify timeline, etc.). Do NOT re-run operations or start new ones. "
            "If the user asks something out of scope, call the route_to_main tool."
        )

    system = f"{REMITTANCE_SCOPE}\n{LLM_GUIDELINES}\n{get_channel_guidelines(state)}\n{task}"
    llm = _get_llm()
    response = await llm.ainvoke(
        [SystemMessage(content=system)] + state["messages"],
        config={"tags": ["chat"]},
    )

    if check_route_to_main(response):
        return {"messages": [response], "error_message": ROUTE_TO_MAIN}

    return {"messages": [response], "follow_up_count": follow_up_count + 1}


# Step 7 Case B-2 — Wait for Follow-up [interrupt] ──────────────────────────


async def respond_to_user_wait(state: RemittanceState) -> dict:
    """Pause for a possible follow-up question."""
    last_msg = state["messages"][-1]
    user_response = interrupt({"message": last_msg.content, "type": "follow_up"})
    return {"messages": user_response["messages"]}


# Handle follow-up classification [LLM] ───────────────────────────────────────


async def handle_followup(state: RemittanceState) -> dict:
    """Classify the user's follow-up as a question, sign-off, or out-of-scope."""
    conversation = _format_conversation(state["messages"], last_n=4)

    system = (
        "You are an expert classifier for a remittance support system.\n\n"
        f"Here is the recent conversation:\n<conversation>\n{conversation}\n</conversation>\n\n"
        "The user is in an ongoing remittance support conversation. "
        "Based on the user's latest message, classify it as exactly one of:\n"
        '- "follow_up": user has a clarification question about the transfer/operation\n'
        '- "sign_off": user is done (e.g., "thank you", "bye", "that\'s all")\n'
        '- "out_of_scope": user is asking about something unrelated or a different operation\n'
    )

    llm = _get_llm()
    response = await llm.ainvoke(
        [
            SystemMessage(content=system),
            HumanMessage(content="Classify the user's latest message. Respond with ONLY the label, nothing else."),
        ],
        config={"tags": ["internal"]},
    )
    classification = response.content.strip().lower()

    if "sign_off" in classification:
        # Force the follow-up count to max so the routing edge sends to close_ticket.
        return {"follow_up_count": MAX_FOLLOW_UPS}

    if "out_of_scope" in classification:
        return {"error_message": ROUTE_TO_MAIN}

    # It's a follow-up — routing edge will loop back to respond_to_user.
    return {}


# Close ticket [Code + LLM] ───────────────────────────────────────────────────


async def close_ticket(state: RemittanceState) -> dict:
    """Summarise the conversation into a ticket note and close."""
    writer = get_stream_writer()
    summary = await _summarize_and_append_note(state, status="resolved")

    ticket_data = {
        "ticketId": state["ticket_id"],
        "status": "Resolved",
        "summary": summary,
        "category": state["current_domain"],
        "issue": state["intent"],
        "createdTime": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    }
    writer({"type": "ticket_info", "ticket_data": ticket_data})

    writer({"type": "node_output", "node": "close_ticket", "content": "Support ticket updated"})
    
    content = (
        "Thank you for contacting Botim support. "
        "Your case has been noted. Have a great day!"
    )
    writer({"type": "template_message", "content": content})
    writer({"type": "satisfaction"})
    return {"messages": [AIMessage(content=content)]}


# Terminal nodes ───────────────────────────────────────────────────────────────


async def terminate(state: RemittanceState) -> dict:
    """End the conversation, optionally with an error/info message."""
    writer = get_stream_writer()
    error = state.get("error_message")
    if error and error != ROUTE_TO_MAIN:
        writer({"type": "template_message", "content": error})
        return {"messages": [AIMessage(content=error)]}
    return {}



# ────────────────────────────────────────────────────────────────────────────
# Routing functions (pure, sync)
# ────────────────────────────────────────────────────────────────────────────


def route_after_intent_classification(state: RemittanceState) -> str:
    if state.get("error_message"):
        return "terminate"
    intent = state.get("intent")
    count = state.get("intent_clarification_count", 0)
    if intent in ("ambiguous", "unsupported"):
        if count >= MAX_INTENT_ATTEMPTS:
            return "terminate"
        return "intent_clarification_respond"
    return "fetch_transfers"


def route_after_identify_transfer_respond(state: RemittanceState) -> str:
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "route_to_main_node"
    if state.get("error_message"):
        return "terminate"
    return "identify_transfer_wait"


def route_after_respond_to_user(state: RemittanceState) -> str:
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "route_to_main_node"
    return "respond_to_user_wait"


def route_after_fetch(state: RemittanceState) -> str:
    if state.get("error_message"):
        return "terminate"
    transfers = state.get("transfer_candidates") or []
    if not transfers:
        return "terminate"
    return "identify_transfer_respond"


def route_after_confirmation(state: RemittanceState) -> str:
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "route_to_main_node"
    if state.get("selected_transfer_id"):
        return "create_ticket"
    # Rejected — check retry budget.
    count = state.get("transfer_confirmation_count", 0)
    if count >= MAX_TRANSFER_CONFIRM_ATTEMPTS:
        return "terminate"
    return "identify_transfer_respond"


def route_after_execution(state: RemittanceState) -> str:
    if state.get("error_message"):
        return "terminate"
    result = state.get("intent_result") or {}
    if result.get("requires_escalation", False):
        return "escalate_node"
    return "respond_to_user_respond"


def route_after_followup(state: RemittanceState) -> str:
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "route_to_main_node"
    if state.get("follow_up_count", 0) >= MAX_FOLLOW_UPS:
        return "close_ticket"
    return "respond_to_user_respond"


# ────────────────────────────────────────────────────────────────────────────
# Graph construction
# ──────────────────────────────────────────────��─────────────────────────────


def create_remittance_graph() -> StateGraph:
    """Build and return the (uncompiled) remittance subgraph."""

    workflow = StateGraph(RemittanceState)

    # -- nodes --
    workflow.add_node("entry", entry_node)
    workflow.add_node("intent_classification", intent_classification)
    workflow.add_node("intent_clarification_respond", intent_clarification_respond)
    workflow.add_node("intent_clarification_wait", intent_clarification_wait)
    workflow.add_node("fetch_transfers", fetch_transfers)
    workflow.add_node("identify_transfer_respond", identify_transfer_respond)
    workflow.add_node("identify_transfer_wait", identify_transfer_wait)
    workflow.add_node("handle_confirmation", handle_confirmation)
    workflow.add_node("create_ticket", create_ticket)
    workflow.add_node("load_transfer_details", load_transfer_details)
    workflow.add_node("execute_intent", execute_intent)
    workflow.add_node("escalate_node", escalate_node)
    workflow.add_node("respond_to_user_respond", respond_to_user_respond)
    workflow.add_node("respond_to_user_wait", respond_to_user_wait)
    workflow.add_node("handle_followup", handle_followup)
    workflow.add_node("close_ticket", close_ticket)
    workflow.add_node("terminate", terminate)
    workflow.add_node("route_to_main_node", route_to_main_node)

    # -- entry point --
    workflow.set_entry_point("entry")

    # -- edges --

    # Step 1 → Step 2.1
    workflow.add_edge("entry", "intent_classification")

    # Step 2.1 → Step 2.2 | Step 3.1 | END
    workflow.add_conditional_edges(
        "intent_classification",
        route_after_intent_classification,
        {
            "intent_clarification_respond": "intent_clarification_respond",
            "fetch_transfers": "fetch_transfers",
            "terminate": "terminate",
        },
    )

    # Step 2.2a → Step 2.2b (LLM response ready, now wait for user)
    workflow.add_edge("intent_clarification_respond", "intent_clarification_wait")

    # Step 2.2b (after interrupt + resume) → Step 2.1
    workflow.add_edge("intent_clarification_wait", "intent_classification")

    # Step 3.1 → Step 3.2a | END
    workflow.add_conditional_edges(
        "fetch_transfers",
        route_after_fetch,
        {
            "identify_transfer_respond": "identify_transfer_respond",
            "terminate": "terminate",
        },
    )

    # Step 3.2a → Step 3.2b | route_to_main | END
    workflow.add_conditional_edges(
        "identify_transfer_respond",
        route_after_identify_transfer_respond,
        {
            "identify_transfer_wait": "identify_transfer_wait",
            "route_to_main_node": "route_to_main_node",
            "terminate": "terminate",
        },
    )

    # Step 3.2b (after interrupt + resume) → Step 3.4
    workflow.add_edge("identify_transfer_wait", "handle_confirmation")

    # Step 3.4 → Step 4 | Step 3.2a (retry) | END | route_to_main
    workflow.add_conditional_edges(
        "handle_confirmation",
        route_after_confirmation,
        {
            "create_ticket": "create_ticket",
            "identify_transfer_respond": "identify_transfer_respond",
            "terminate": "terminate",
            "route_to_main_node": "route_to_main_node",
        },
    )

    # Step 4 → Step 5
    workflow.add_edge("create_ticket", "load_transfer_details")

    # Step 5 → Step 6
    workflow.add_edge("load_transfer_details", "execute_intent")

    # Step 6 → Step 7A | Step 7B | END
    workflow.add_conditional_edges(
        "execute_intent",
        route_after_execution,
        {
            "escalate_node": "escalate_node",
            "respond_to_user_respond": "respond_to_user_respond",
            "terminate": "terminate",
        },
    )

    # Step 7A → END
    workflow.add_edge("escalate_node", END)

    # Step 7B-1 → Step 7B-2 | route_to_main
    workflow.add_conditional_edges(
        "respond_to_user_respond",
        route_after_respond_to_user,
        {
            "respond_to_user_wait": "respond_to_user_wait",
            "route_to_main_node": "route_to_main_node",
        },
    )

    # Step 7B-2 (after interrupt + resume) → handle_followup
    workflow.add_edge("respond_to_user_wait", "handle_followup")

    # handle_followup → respond_to_user_respond (loop) | close_ticket | route_to_main
    workflow.add_conditional_edges(
        "handle_followup",
        route_after_followup,
        {
            "respond_to_user_respond": "respond_to_user_respond",
            "close_ticket": "close_ticket",
            "route_to_main_node": "route_to_main_node",
        },
    )

    # Terminal edges
    workflow.add_edge("close_ticket", END)
    workflow.add_edge("terminate", END)
    workflow.add_edge("route_to_main_node", END)

    return workflow
