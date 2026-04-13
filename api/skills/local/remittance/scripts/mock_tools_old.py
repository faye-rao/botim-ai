"""
Remittance agent tools (v2).
Dummy implementations — will be replaced by an MCP server in a future iteration.
"""

from datetime import datetime, timezone
from langchain_core.tools import tool


# ---------------------------------------------------------------------------
# Step 3.1 — Retrieve Transfer History
# ---------------------------------------------------------------------------

# All transfers keyed by unique transfer_id.
TRANSFER_DATA: dict = {
    "TRF-1001": {
        "transfer_id": "TRF-1001",
        "amount": 20000.00,
        "currency": "₹",
        "sender_name": "John Doe",
        "recipient_name": "Mete Deniz",
        "destination_country": "India",
        "status": "Within SLA",
        "created_at": "2026-04-09 08:00",
        "estimated_delivery": "2026-04-11 14:00",
        "aml_channel": "WU",
    },
    "TRF-1002": {
        "transfer_id": "TRF-1002",
        "amount": 500.00,
        "currency": "$",
        "sender_name": "John Doe",
        "recipient_name": "Bob Lee",
        "destination_country": "Philippines",
        "status": "AML Hold",
        "created_at": "2026-03-27 11:00",
        "estimated_delivery": "2026-03-30 15:00",
        "aml_channel": "MG",
    },
    "TRF-1003": {
        "transfer_id": "TRF-1003",
        "amount": 15000.00,
        "currency": "₹",
        "sender_name": "John Doe",
        "recipient_name": "Clark Kong",
        "destination_country": "India",
        "status": "SLA Breach",
        "created_at": "2026-04-01 17:00",
        "estimated_delivery": "2026-04-04 18:00",
        "aml_channel": "WU",
    },
    "TRF-2001": {
        "transfer_id": "TRF-2001",
        "amount": 500.00,
        "currency": "$",
        "sender_name": "Salah Imad",
        "recipient_name": "Osman Atiya",
        "destination_country": "Egypt",
        "status": "System Issue",
        "created_at": "2026-04-07 08:00",
        "estimated_delivery": "2026-04-09 14:00",
        "aml_channel": "MG",
    },
    "TRF-2002": {
        "transfer_id": "TRF-2002",
        "amount": 1000.00,
        "currency": "$",
        "sender_name": "Salah Imad",
        "recipient_name": "Hamed Obed",
        "destination_country": "Philippines",
        "status": "AML Hold",
        "created_at": "2026-03-27 11:00",
        "estimated_delivery": "2026-03-30 15:00",
        "aml_channel": "WU",
    },
    "TRF-2003": {
        "transfer_id": "TRF-2003",
        "amount": 1500.00,
        "currency": "$",
        "sender_name": "Salah Imad",
        "recipient_name": "Ali Amer",
        "destination_country": "Egypt",
        "status": "Delivered",
        "created_at": "2026-03-19 17:00",
        "estimated_delivery": "2026-03-22 18:00",
        "aml_channel": "MG",
    },
    "TRF-3001": {
        "transfer_id": "TRF-3001",
        "amount": 25000.00,
        "currency": "₹",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Mete Deniz",
        "destination_country": "India",
        "status": "Within SLA",
        "created_at": "2026-04-09 08:00",
        "estimated_delivery": "2026-04-11 14:00",
        "aml_channel": "WU",
    },
    "TRF-3002": {
        "transfer_id": "TRF-3002",
        "amount": 700.00,
        "currency": "$",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Bob Lee",
        "destination_country": "Philippines",
        "status": "AML Hold",
        "created_at": "2026-03-27 11:00",
        "estimated_delivery": "2026-03-30 15:00",
        "aml_channel": "MG",
    },
    "TRF-3003": {
        "transfer_id": "TRF-3003",
        "amount": 15500.00,
        "currency": "₹",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Clark Kong",
        "destination_country": "India",
        "status": "Delivered",
        "created_at": "2026-04-01 17:00",
        "estimated_delivery": "2026-04-04 18:00",
        "aml_channel": "WU",
    },
}

# Maps each user to their transfer IDs.
_USER_TRANSFER_IDS: dict = {
    "u1": ["TRF-1001", "TRF-1002", "TRF-1003"],
    "u2": ["TRF-2001", "TRF-2002", "TRF-2003"],
    "u3": ["TRF-3001", "TRF-3002", "TRF-3003"],
}


@tool
def get_recent_transactions(user_id: str, days_lookback: int) -> dict:
    """Fetches the list of remittance transfers associated with the current user."""
    transfer_ids = _USER_TRANSFER_IDS.get(user_id, _USER_TRANSFER_IDS["u1"])
    transfers = [TRANSFER_DATA[tid] for tid in transfer_ids if tid in TRANSFER_DATA]
    return {"transfers": transfers}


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
    from uuid import uuid4
    ticket_id = str(uuid4())
    return {
        "ticket_id": f"TKT-{ticket_id}",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# Step 5 — Load Transfer Details
# ---------------------------------------------------------------------------

@tool
def get_transfer_status(transfer_id: str) -> dict:
    """Fetches full details for a specific remittance transfer."""
    return TRANSFER_DATA.get(transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"})


# ---------------------------------------------------------------------------
# Step 6 — Execute Intent Operations
# ---------------------------------------------------------------------------

@tool
def status_tracking(transfer_id: str) -> dict:
    """Returns agent instructions for handling a status tracking request."""
    transfer_details = TRANSFER_DATA.get(transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"})
    if transfer_details.get("status", "") == "AML Hold":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer is currently on hold due to AML. "
                "Inform the user that a diagnostic report will be prepared and his/her case will be redirected to the Operations Expert. "
            ),
    }

    elif transfer_details.get("status", "") == "SLA Breach":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer is currently outside SLA. "
                "Inform the user that a diagnostic report will be prepared and his/her case will be redirected to the Operations Expert. "
            ),
        }

    elif transfer_details.get("status", "") == "Within SLA":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": False,
            "agent_instruction": (
                "The transfer is currently within SLA and on track for delivery by the estimated date. "
                "Inform the user that their transfer is processing normally within the estimated delivery date."
            ),
        }
    elif transfer_details.get("status", "") == "Delivered":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": False,
            "agent_instruction": (
                "The transfer has been successfully delivered to the recipient. "
                "Inform the user that their transfer has been successfully delivered to the recipient."
            ),
        }
    elif transfer_details.get("status", "") == "System Issue":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer is currently on hold due to a system issue. "
                "Inform the user that a diagnostic report will be prepared and his/her case will be redirected to the Operations Expert. "
            ),
        }
    else:
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer is currently on hold. "
                "Inform the user that a diagnostic report will be prepared and his/her case will be redirected to the Operations Expert. "
            ),
        }


@tool
def change_name(transfer_id: str) -> dict:
    """Checks if a recipient name change is allowed and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"})
    if transfer_details.get("status", "") == "Within SLA":
        return {
            "name_change_status": "allowed",
            "notes": "Transfer has not yet been picked up by the partner.",
            "url": "www.example.com",
            "requires_escalation": False,
            "agent_instruction": (
                "The name change is allowed at this stage. "
                "Ask the user to change the name through the Botim application."
            ),
        }
    else:
        return {
            "name_change_status": "not_allowed",
            "notes": "Transfer has already been picked up by the partner.",
            "requires_escalation": True,
            "agent_instruction": (
                "The name change is not allowed at this stage. "
                "Inform the user that the transfer has already been picked up by the partner."
            ),
        }


@tool
def cancel_transfer(transfer_id: str) -> dict:
    """Checks if a transfer cancellation is allowed and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"})
    if transfer_details.get("status", "") != "Within SLA":
        return {
            "cancellation_status": "not_allowed",
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer cancellation is not allowed at this stage. "
                "Inform the user that the transfer has already been picked up by the partner."
            ),
        }
    return {
        "cancellation_status": "is_allowed",
        "requires_escalation": False,
        "url": "www.example.com",
        "agent_instruction": (
            "The transfer is eligible for cancellation. "
            "Inform the user to follow the steps in the Botim Application to cancel the transfer."
        ),
    }


@tool
def failure_remittance(transfer_id: str) -> dict:
    """Checks failure reasons for a failed transfer and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"})
    if transfer_details.get("status", "") in ["AML Hold", "System Issue", "SLA Breach"]:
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
    else:
        return {
            "failure_status": "user_failure",
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer failed due to a user error. "
                "Inform the user that a refund will be initiated automatically."
            ),
        }


# ---------------------------------------------------------------------------
# Identity Verification (used by search_remittance_order)
# ---------------------------------------------------------------------------

_VALID_USERS = {"u1": "John Doe", "u2": "Salah Imad", "u3": "Ana Ruiz"}


@tool
def user_id_check(user_id: str = "") -> dict:
    """Verifies that the user_id is valid and matches an active account before sensitive searches."""
    if not user_id:
        return {"error": "user_id is strictly required. You MUST ask the user for their user ID before proceeding."}
    if user_id in _VALID_USERS:
        return {"verified": True, "user_id": user_id, "name": _VALID_USERS[user_id]}
    return {"verified": False, "user_id": user_id, "error": "User not found or inactive"}


# ---------------------------------------------------------------------------
# Case Summary (used by cancel_remittance, change_beneficiary_name)
# ---------------------------------------------------------------------------


@tool
def generate_case_summary(transfer_id: str, issue: str) -> dict:
    """Generates a summary of the case before handing off to a human agent."""
    return {
        "summary": f"Transfer {transfer_id}: {issue}. Needs manual review.",
        "generated_at": datetime.now(timezone.utc).isoformat(),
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
