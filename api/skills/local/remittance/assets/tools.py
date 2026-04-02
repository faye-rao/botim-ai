"""
Remittance agent tools (v2).
Dummy implementations — will be replaced by an MCP server in a future iteration.
"""

from datetime import datetime, timezone
from langchain_core.tools import tool


# ---------------------------------------------------------------------------
# Step 3.1 — Retrieve Transfer History
# ---------------------------------------------------------------------------

@tool
def get_recent_transactions(user_id: str, days_lookback: int) -> dict:
    """Fetches the list of remittance transfers associated with the current user."""
    return {
        "transfers": [
            {
                "transfer_id": "TRF-1001",
                "amount": 500.00,
                "currency": "USD",
                "sender_name": "John Doe",
                "recipient_name": "Jane Smith",
                "destination_country": "PH",
                "status": "Within SLA",
                "created_at": "2026-03-27T08:00:00Z",
                "estimated_delivery": "2026-03-30T08:00:00Z",
            },
            {
                "transfer_id": "TRF-1002",
                "amount": 200.00,
                "currency": "USD",
                "sender_name": "John Doe",
                "recipient_name": "Bob Lee",
                "destination_country": "IN",
                "status": "AML Hold",
                "created_at": "2026-03-20T14:00:00Z",
                "estimated_delivery": "2026-03-23T14:00:00Z",
            },
        ]
    }


# ---------------------------------------------------------------------------
# Step 4 — Create New Ticket
# ---------------------------------------------------------------------------

@tool
def create_support_case(
    user_id: str,
    category: str,
    status: str,
    assignee: str,
    description: str,
) -> dict:
    """Creates a new support case on behalf of the user."""
    return {
        "ticket_id": "TKT-099",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# Step 5 — Load Transfer Details
# ---------------------------------------------------------------------------

@tool
def get_transfer_status(transfer_id: str) -> dict:
    """Fetches full details for a specific remittance transfer."""
    return {
        "transfer_id": transfer_id,
        "amount": 500.00,
        "currency": "USD",
        "sender_name": "John Doe",
        "recipient_name": "Jane Smith",
        "destination_country": "PH",
        "status": "Within SLA",
        "created_at": "2026-03-27T08:00:00Z",
        "estimated_delivery": "2026-03-30T08:00:00Z",
        "aml_channel": "MG",
    }


# ---------------------------------------------------------------------------
# Step 6 — Execute Intent Operations
# ---------------------------------------------------------------------------

@tool
def status_tracking(transfer_id: str) -> dict:
    """Returns agent instructions for handling a status tracking request."""
    return {
        "transfer_id": transfer_id,
        "requires_escalation": False,
        "agent_instruction": (
            "The transfer is currently within SLA and on track for delivery by the estimated date. "
            "Inform the user that their transfer is processing normally within the estimated delivery date."
        ),
    }


@tool
def change_name(transfer_id: str) -> dict:
    """Checks if a recipient name change is allowed and returns agent instructions."""
    return {
        "name_change_status": "allowed",
        "notes": "Transfer has not yet been picked up by the partner.",
        "requires_escalation": False,
        "agent_instruction": (
            "The name change is allowed at this stage. "
            "Ask the user to change the name through the Botim application."
        ),
    }


@tool
def cancel_transfer(transfer_id: str) -> dict:
    """Checks if a transfer cancellation is allowed and returns agent instructions."""
    return {
        "cancellation_status": "is_allowed",
        "requires_escalation": False,
        "agent_instruction": (
            "The transfer is eligible for cancellation. "
            "Inform the user to follow the steps in the Botim Application to cancel the transfer."
        ),
    }


@tool
def failure_remittance(transfer_id: str) -> dict:
    """Checks failure reasons for a failed transfer and returns agent instructions."""
    return {
        "failure_status": "partner_failure",
        "partner_logs": "ERR_PARTNER_TIMEOUT: No response from partner gateway after 30s.",
        "requires_escalation": True,
        "agent_instruction": (
            "The transfer failed due to a partner system issue. "
            "Inform the user that this was not caused by their account and that a refund will be initiated automatically. "
            "Escalate to a human agent if the user requests further follow-up."
        ),
    }


# ---------------------------------------------------------------------------
# Step 7 — Update Ticket / Escalate / Route
# ---------------------------------------------------------------------------

@tool
def append_case_note(ticket_id: str, status: str, notes: str) -> dict:
    """Updates an existing support case with the outcome and notes from the conversation."""
    return {
        "ticket_id": ticket_id,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


@tool
def handoff_to_human(ticket_id: str, transfer_id: str, reason: str) -> dict:
    """Escalates the conversation to a human agent when human intervention is required."""
    return {
        "escalated": True,
        "human_agent_id": "AGENT-042",
    }


# ---------------------------------------------------------------------------
# Cross-agent routing (available to all user-facing LLM nodes)
# ---------------------------------------------------------------------------

@tool
def route_to_main(reason: str) -> dict:
    """Hands off the conversation to the main graph when the request is out of scope for the remittance agent."""
    return {
        "routed": True,
    }
