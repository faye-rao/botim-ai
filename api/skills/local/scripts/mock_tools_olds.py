"""
Remittance agent tools (v4).
Dummy implementations — will be replaced by an MCP server in a future iteration.
"""

from __future__ import annotations
from datetime import datetime, timezone
import json
from pathlib import Path
import re

from langchain_core.tools import tool

# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------

TRANSFER_DATA: dict = {
    "TRF-1001": {
        "transfer_id": "TRF-1001",
        "amount": 200.00,
        "currency": "USD",
        "sender_name": "John Doe",
        "recipient_name": "Mete Deniz",
        "destination_country": "IN",
        "status": "Within SLA",
        "channel": "Cash Pickup",
        "created_at": "2026-04-09T08:00:00Z",
        "estimated_delivery": "2026-04-11T14:00:00Z",
        "aml_channel": "WU",
    },
    "TRF-1002": {
        "transfer_id": "TRF-1002",
        "amount": 500.00,
        "currency": "USD",
        "sender_name": "John Doe",
        "recipient_name": "Bob Lee",
        "destination_country": "PH",
        "status": "AML Hold",
        "channel": "Bank Transfer",
        "created_at": "2026-03-27T11:00:00Z",
        "estimated_delivery": "2026-03-30T15:00:00Z",
        "aml_channel": "MG",
    },
    "TRF-1003": {
        "transfer_id": "TRF-1003",
        "amount": 1500.00,
        "currency": "USD",
        "sender_name": "John Doe",
        "recipient_name": "Clark Kong",
        "destination_country": "IN",
        "status": "SLA Breach",
        "channel": "Cash Pickup",
        "created_at": "2026-04-01T17:00:00Z",
        "estimated_delivery": "2026-04-04T18:00:00Z",
        "aml_channel": "WU",
    },
    "TRF-2001": {
        "transfer_id": "TRF-2001",
        "amount": 500.00,
        "currency": "USD",
        "sender_name": "Salah Imad",
        "recipient_name": "Osman Atiya",
        "destination_country": "EG",
        "status": "SLA Breach",
        "channel": "Bank Transfer",
        "created_at": "2026-04-07T08:00:00Z",
        "estimated_delivery": "2026-04-09T14:00:00Z",
        "aml_channel": "MG",
    },
    "TRF-2002": {
        "transfer_id": "TRF-2002",
        "amount": 100.00,
        "currency": "USD",
        "sender_name": "Salah Imad",
        "recipient_name": "Hamed Obed",
        "destination_country": "PH",
        "status": "AML Hold",
        "channel": "Wallet",
        "created_at": "2026-03-27T11:00:00Z",
        "estimated_delivery": "2026-03-30T15:00:00Z",
        "aml_channel": "WU",
    },
    "TRF-2003": {
        "transfer_id": "TRF-2003",
        "amount": 1500.00,
        "currency": "USD",
        "sender_name": "Salah Imad",
        "recipient_name": "Ali Amer",
        "destination_country": "EG",
        "status": "Delivered",
        "channel": "Bank Transfer",
        "created_at": "2026-03-19T17:00:00Z",
        "estimated_delivery": "2026-03-22T18:00:00Z",
        "aml_channel": "MG",
    },
    "TRF-3001": {
        "transfer_id": "TRF-3001",
        "amount": 200.00,
        "currency": "USD",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Mete Deniz",
        "destination_country": "IN",
        "status": "Within SLA",
        "channel": "Cash Pickup",
        "created_at": "2026-04-09T08:00:00Z",
        "estimated_delivery": "2026-04-11T14:00:00Z",
        "aml_channel": "WU",
    },
    "TRF-3002": {
        "transfer_id": "TRF-3002",
        "amount": 500.00,
        "currency": "USD",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Bob Lee",
        "destination_country": "PH",
        "status": "AML Hold",
        "channel": "Bank Transfer",
        "created_at": "2026-03-27T11:00:00Z",
        "estimated_delivery": "2026-03-30T15:00:00Z",
        "aml_channel": "MG",
    },
    "TRF-3003": {
        "transfer_id": "TRF-3003",
        "amount": 1500.00,
        "currency": "USD",
        "sender_name": "Ana Ruiz",
        "recipient_name": "Clark Kong",
        "destination_country": "IN",
        "status": "Delivered",
        "channel": "Cash Pickup",
        "created_at": "2026-04-01T17:00:00Z",
        "estimated_delivery": "2026-04-04T18:00:00Z",
        "aml_channel": "WU",
    },
}

_USER_TRANSFER_IDS: dict = {
    "u1": ["TRF-1001", "TRF-1002", "TRF-1003"],
    "u2": ["TRF-2001", "TRF-2002", "TRF-2003"],
    "u3": ["TRF-3001", "TRF-3002", "TRF-3003"],
}

_CASE_DATA: dict = {
    "TKT-9901": {
        "ticket_id": "TKT-9901",
        "user_id": "u1",
        "related_transfer": "TRF-1003",
        "status": "In Progress",
        "category": "delayed_transfer",
        "last_updated": "2026-04-10T10:00:00Z",
        "summary": "Customer reported delayed transfer. Operations team investigating SLA breach.",
    },
    "TKT-8801": {
        "ticket_id": "TKT-8801",
        "user_id": "u2",
        "related_transfer": "TRF-2002",
        "status": "Pending Review",
        "category": "aml_hold",
        "last_updated": "2026-04-08T14:00:00Z",
        "summary": "AML hold triggered on transfer. Compliance team reviewing documentation.",
    },
}


_TRANSFER_ID_DISPLAY_LEN = 4
_EID_DIGIT_LENGTH = 4
_MIN_WORD_LEN = 2
_OPS_REDIRECT = (
    "Inform the user that a diagnostic report will be prepared and "
    "their case will be redirected to the Operations Expert."
)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _censor_transfer(transfer: dict) -> dict:
    censored = dict(transfer)
    for field in ("recipient_name", "sender_name"):
        name = censored.get(field, "")
        if name:
            parts = name.split()
            censored[field] = " ".join(p[0] + "*" * (len(p) - 1) for p in parts)

    # We provide the unmasked transfer_id for backend tool calls,
    # but we can provide a display_id for the LLM to use in text.
    censored["display_id"] = (
        censored["transfer_id"][:_TRANSFER_ID_DISPLAY_LEN] + "***"
        if len(censored.get("transfer_id", "")) > _TRANSFER_ID_DISPLAY_LEN
        else "***"
    )
    return censored


# ---------------------------------------------------------------------------
# Transfer History
# ---------------------------------------------------------------------------


@tool
def get_recent_transactions(user_id: str, days_lookback: int) -> dict:
    """Fetches the list of remittance transfers associated with the current user."""
    transfer_ids = _USER_TRANSFER_IDS.get(user_id, _USER_TRANSFER_IDS["u1"])
    transfers = [TRANSFER_DATA[tid] for tid in transfer_ids if tid in TRANSFER_DATA]
    return {"transfers": [_censor_transfer(t) for t in transfers]}


# ---------------------------------------------------------------------------
# Support Case Management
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

    return {
        "ticket_id": f"TKT-{uuid4()}",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@tool
def get_case_status(user_id: str, ticket_id: str = "", issue_topic: str = "") -> dict:
    """Fetches the current status of an existing support ticket by ticket_id or issue_topic."""
    if ticket_id and ticket_id in _CASE_DATA:
        case = _CASE_DATA[ticket_id]
        if case["user_id"] != user_id:
            return {"error": "Ticket not found for this user."}
        return case
    if issue_topic:
        topic_lower = issue_topic.lower()
        for case in _CASE_DATA.values():
            if case["user_id"] == user_id and (
                topic_lower in case["category"]
                or topic_lower in case["summary"].lower()
            ):
                return case
    return {
        "ticket_id": ticket_id or "UNKNOWN",
        "status": "Not Found",
        "summary": "No matching ticket found forr this user.",
    }


@tool
def generate_case_summary(transfer_id: str, issue: str) -> dict:
    """Generates a summary of the case before handing off to a human agent."""
    return {
        "summary": f"Transfer {transfer_id}: {issue}. Needs manual review.",
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


@tool
def append_case_note(ticket_id: str, status: str, notes: str) -> dict:
    """Updates an existing support case with the outcome and notes from the conversation."""
    return {
        "ticket_id": ticket_id,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# Transfer Details & Intent Operations
# ---------------------------------------------------------------------------


@tool
def get_transfer_status(transfer_id: str) -> dict:
    """Fetches full details for a specific remittance transfer."""
    transfer = TRANSFER_DATA.get(
        transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"}
    )
    return _censor_transfer(transfer)


@tool
def status_tracking(transfer_id: str) -> dict:
    """Returns agent instructions for handling a status tracking request."""
    transfer_details = TRANSFER_DATA.get(
        transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"}
    )
    status = transfer_details.get("status", "")

    if status == "AML Hold":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": "The transfer is currently on hold due to AML. "
            + _OPS_REDIRECT,
        }
    elif status == "SLA Breach":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": "The transfer is currently outside SLA. "
            + _OPS_REDIRECT,
        }
    elif status == "Within SLA":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": False,
            "agent_instruction": (
                "The transfer is currently within SLA and on track for delivery by the estimated date. "
                "Inform the user that their transfer is processing normally."
            ),
        }
    elif status == "Delivered":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": False,
            "agent_instruction": (
                "The transfer has been successfully delivered to the recipient. "
                "Inform the user that their transfer has been successfully delivered."
            ),
        }
    elif status == "System Issue":
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": "The transfer is currently on hold due to a system issue. "
            + _OPS_REDIRECT,
        }
    else:
        return {
            "transfer_id": transfer_id,
            "requires_escalation": True,
            "agent_instruction": "The transfer is currently on hold. " + _OPS_REDIRECT,
        }


@tool
def update_beneficiary_name(transfer_id: str, new_name: str) -> dict:
    """Submits a request to update the beneficiary name for an eligible transfer."""
    transfer = TRANSFER_DATA.get(transfer_id)
    if not transfer:
        return {"error": "Transfer not found"}

    # Mocking successful name update
    return {
        "status": "success",
        "transfer_id": transfer_id,
        "new_name": new_name,
        "message": "Name change successfully submitted.",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


@tool
def change_name(transfer_id: str) -> dict:
    """Checks if a recipient name change is allowed and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(
        transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"}
    )
    channel = transfer_details.get("channel", "")
    status = transfer_details.get("status", "")

    if channel != "Cash Pickup":
        return {
            "name_change_status": "not_allowed",
            "reason": f"Channel is {channel}. Name changes are only permitted for Cash Pickup transfers.",
            "requires_escalation": False,
            "agent_instruction": (
                "The name change is not allowed because this transfer uses a channel other than Cash Pickup. "
                "Inform the user that name changes are only possible for Cash Pickup transfers."
            ),
        }

    if status not in ("Within SLA", "Pending", "Processing"):
        return {
            "name_change_status": "not_allowed",
            "reason": f"Transfer status is {status}. Name changes require Pending or Processing status.",
            "requires_escalation": False,
            "agent_instruction": (
                "The name change is not allowed because the transfer has already been processed. "
                "Inform the user that name changes can only be made while the transfer is still pending."
            ),
        }

    return {
        "name_change_status": "allowed",
        "channel": channel,
        "notes": "Transfer has not yet been picked up by the partner.",
        "requires_escalation": False,
        "agent_instruction": (
            "The name change is allowed at this stage. "
            "Guide the user to update the recipient name through the Botim application. "
            "Remind the user that the new name must exactly match the recipient's government-issued ID."
        ),
    }


@tool
def execute_cancellation(transfer_id: str) -> dict:
    """Executes a cancellation for an eligible transfer."""
    transfer = TRANSFER_DATA.get(transfer_id)
    if not transfer:
        return {"error": "Transfer not found"}

    # Mocking successful cancellation
    return {
        "status": "success",
        "transfer_id": transfer_id,
        "message": "Cancellation request successfully submitted.",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


@tool
def cancel_transfer(transfer_id: str) -> dict:
    """Checks if a transfer cancellation is allowed and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(
        transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"}
    )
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
        "agent_instruction": (
            "The transfer is eligible for cancellation. "
            "Inform the user to follow the steps in the Botim Application to cancel the transfer."
        ),
    }


@tool
def failure_remittance(transfer_id: str) -> dict:
    """Checks failure reasons for a failed transfer and returns agent instructions."""
    transfer_details = TRANSFER_DATA.get(
        transfer_id, {"transfer_id": transfer_id, "error": "Transfer not found"}
    )
    if transfer_details.get("status", "") in ["AML Hold", "System Issue", "SLA Breach"]:
        return {
            "failure_status": "partner_failure",
            "partner_logs": "ERR_PARTNER_TIMEOUT: No response from partner gateway after 30s.",
            "requires_escalation": True,
            "agent_instruction": (
                "The transfer failed due to a partner system issue. "
                "Inform the user that this was not caused by their account "
                "and that a refund will be initiated automatically. "
                "Escalate to a human agent if the user requests further follow-up."
            ),
        }
    return {
        "failure_status": "user_failure",
        "requires_escalation": True,
        "agent_instruction": (
            "The transfer failed due to a user error. Inform the user that a refund will be initiated automatically."
        ),
    }


# ---------------------------------------------------------------------------
# Identity Verification
# ---------------------------------------------------------------------------

_VALID_USERS = {"u1": "John Doe", "u2": "Salah Imad", "u3": "Ana Ruiz"}


@tool
def user_id_check(user_id: str = "") -> dict:
    """Verifies that the user_id is valid and matches an active account before sensitive searches."""
    if not user_id:
        return {
            "error": "user_id is strictly required. You MUST ask the user for their user ID before proceeding."
        }
    if user_id in _VALID_USERS:
        return {"verified": True, "user_id": user_id, "name": _VALID_USERS[user_id]}
    return {
        "verified": False,
        "user_id": user_id,
        "error": "User not found or inactive",
    }


@tool
def verify_eid_digits(user_id: str, eid_digits: str) -> dict:
    """Verifies the last 4 digits of the user's Emirates ID."""
    if len(str(eid_digits)) != _EID_DIGIT_LENGTH or not str(eid_digits).isdigit():
        return {
            "verified": False,
            "match": False,
            "error": "Invalid format. Must be exactly 4 digits.",
        }

    # Mock behavior: '0000' fails, anything else passes.
    if str(eid_digits) == "0000":
        return {"verified": False, "match": False}

    return {"verified": True, "match": True}


# ---------------------------------------------------------------------------
# Escalation & Routing
# ---------------------------------------------------------------------------


@tool
def handoff_to_human(ticket_id: str, transfer_id: str, reason: str) -> dict:
    """Escalates the conversation to a human agent when human intervention is required."""
    return {
        "escalated": True,
        "human_agent_id": "AGENT-042",
    }


@tool
def route_to_main(reason: str) -> dict:
    """Hands off the conversation to the main graph when the request is out of scope for the remittance agent."""
    return {
        "routed": True,
    }


@tool
def push_csat_widget(widget_type: str, conversation_id: str) -> dict:
    """Triggers a channel-appropriate CSAT widget or voice prompt bound to the conversation ID."""
    if not conversation_id:
        return {"error": "conversation_id is required to bind the CSAT score."}

    # Mocking successful trigger
    return {
        "status": "success",
        "widget_type": widget_type,
        "conversation_id": conversation_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@tool
def hang_up_call(conversation_id: str) -> dict:
    """Releases the resources and explicitly terminates the call for voice channels."""
    if not conversation_id:
        return {"error": "conversation_id is required."}

    return {
        "status": "success",
        "action": "call_terminated",
        "conversation_id": conversation_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------------
# FAQ & Pricing
# ---------------------------------------------------------------------------

_FEE_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 0.012,
    ("AED", "PKR"): 0.015,
    ("AED", "PHP"): 0.018,
    ("AED", "BDT"): 0.020,
    ("AED", "LKR"): 0.022,
    ("AED", "NPR"): 0.025,
    ("AED", "USD"): 0.008,
    ("AED", "GBP"): 0.010,
}

_DEFAULT_FEE_RATE = 0.030

_FX_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 22.65,
    ("AED", "PKR"): 77.80,
    ("AED", "PHP"): 15.42,
    ("AED", "BDT"): 29.55,
    ("AED", "LKR"): 83.10,
    ("AED", "NPR"): 36.20,
    ("AED", "USD"): 0.272,
    ("AED", "GBP"): 0.215,
    ("AED", "EUR"): 0.250,
    ("AED", "SGD"): 0.368,
}

_DEFAULT_FX_RATE = 1.0

_STOP_WORDS = {
    "the",
    "a",
    "an",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "have",
    "has",
    "had",
    "do",
    "does",
    "did",
    "will",
    "would",
    "could",
    "should",
    "may",
    "might",
    "can",
    "shall",
    "for",
    "and",
    "nor",
    "but",
    "or",
    "yet",
    "so",
    "in",
    "on",
    "at",
    "to",
    "from",
    "by",
    "with",
    "about",
    "into",
    "through",
    "during",
    "before",
    "after",
    "above",
    "below",
    "between",
    "out",
    "off",
    "over",
    "under",
    "again",
    "further",
    "then",
    "once",
    "here",
    "there",
    "when",
    "where",
    "why",
    "how",
    "all",
    "each",
    "every",
    "both",
    "few",
    "more",
    "most",
    "other",
    "some",
    "such",
    "no",
    "not",
    "only",
    "own",
    "same",
    "than",
    "too",
    "very",
    "just",
    "because",
    "as",
    "until",
    "while",
    "of",
    "that",
    "this",
    "what",
    "which",
    "who",
    "whom",
    "its",
    "you",
    "your",
    "i",
    "me",
    "my",
    "we",
    "use",
    "get",
    "need",
    "want",
    "like",
    "know",
    "make",
    "take",
    "botim",
    "app",
    "please",
    "help",
    "tell",
    "support",
}

_RELEVANCE_THRESHOLD = 0.5


@tool
def estimate_fee(
    dest_currency: str,
    amount: float,
    source_currency: str = "AED",
) -> dict:
    """Estimate the handling fee for a remittance route."""
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FEE_RATES.get(route, _DEFAULT_FEE_RATE)
    fee_amount = round(amount * rate, 2)
    return {
        "fee_amount": fee_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }


@tool
def estimate_fx(
    dest_currency: str,
    amount: float = 1.0,
    source_currency: str = "AED",
) -> dict:
    """Estimate the exchange rate and converted amount for a remittance route."""
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FX_RATES.get(route, _DEFAULT_FX_RATE)
    converted_amount = round(amount * rate, 2)
    return {
        "rate": rate,
        "converted_amount": converted_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }


@tool
def query_knowledge_base(user_query: str) -> list[str]:
    """Search the Botim knowledge base and return the top 3 closest matching answers."""
    kb_path = Path(__file__).parent / ".." / "bottim_global_faq" / "botim-faqs.json"
    with kb_path.open(encoding="utf-8") as f:
        entries = json.load(f)

    q_clean = re.sub(r"[^\w\s]", "", user_query.lower())
    words = [
        w for w in q_clean.split() if len(w) > _MIN_WORD_LEN and w not in _STOP_WORDS
    ]

    if not words:
        return []

    min_score = max(1 if len(words) == 1 else 2, len(words) * _RELEVANCE_THRESHOLD)

    scored = []
    for entry in entries:
        searchable = (entry.get("question", "") + " " + entry.get("answer", "")).lower()
        score = sum(1 for w in words if w in searchable)
        if score >= min_score:
            scored.append((score, entry.get("answer", "")))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [answer for _, answer in scored[:3]]
