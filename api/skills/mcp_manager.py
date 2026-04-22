# api/skills/mcp_manager.py

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from langchain_mcp_adapters.tools import load_mcp_tools as _load_mcp_tools
from langchain_core.tools import tool
import json

REMITTANCE_MCP_URL = "https://uat-api-intra.test2pay.com/remittance-cs-mcp/mcp"
REMITTANCE_MCP_TOKEN = "Bearer MIIEvgIBADANBgkqhkiG9w0BAQEFAASC"

_STATUS_MAP = {
    "I":  "Initializing",
    "WP": "Waiting Payment",
    "PS": "Payment Success",
    "P":  "In Progress",
    "S":  "Delivered",
    "F":  "Failed",
    "C":  "Cancelled",
    "WF": "Pending Refund",
    "WC": "Pending Cancellation Refund",
    "RS": "Suspended",
    "SF": "Commit Failed",
}

_CHANNEL_MAP = {
    "CASH_PICK_UP": "Cash Pickup",
    "BANK_TRANSFER": "Bank Transfer",
    "MOBILE_WALLET": "Wallet",
    "UPI": "UPI",
}

def _human_status(code: str) -> str:
    return _STATUS_MAP.get(code, code)

def _normalize_channel(code: str) -> str:
    return _CHANNEL_MAP.get(code, code)

def _parse_mcp_response(raw) -> dict:
    """MCP liste veya string response'unu dict'e çevirir."""
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return {"error": "Failed to parse MCP response as JSON", "raw": raw}
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict) and item.get("type") == "text":
                try:
                    return json.loads(item["text"])
                except Exception:
                    return {"error": "Failed to parse MCP response"}
    return raw

# ---------------------------------------------------------------------------
# Session-scoped tool caller
# ---------------------------------------------------------------------------

async def _call_remittance_tool(tool_name: str, params: dict):
    headers = {"Authorization": REMITTANCE_MCP_TOKEN}
    async with httpx.AsyncClient(
        headers=headers,
        timeout=httpx.Timeout(60.0, read=300.0),
        verify=False,
    ) as http_client:
        async with streamable_http_client(REMITTANCE_MCP_URL, http_client=http_client) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                tools = await _load_mcp_tools(session)
                target = next((t for t in tools if t.name == tool_name), None)
                if not target:
                    return {"error": f"Tool '{tool_name}' not found on MCP server"}
                return await target.ainvoke(params)

async def get_remittance_mcp_tools() -> list:
    headers = {"Authorization": REMITTANCE_MCP_TOKEN}
    async with httpx.AsyncClient(
        headers=headers,
        timeout=httpx.Timeout(60.0, read=300.0),
        verify=False,
    ) as http_client:
        async with streamable_http_client(REMITTANCE_MCP_URL, http_client=http_client) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await _load_mcp_tools(session)

# ---------------------------------------------------------------------------
# Wrapped tools
# ---------------------------------------------------------------------------

def build_remittance_tools() -> list:

    @tool
    async def get_transfer_status(transfer_id: str) -> dict:
        """Fetches full details for a specific remittance transfer."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'. Must be numeric."}

        raw = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))

        if isinstance(raw, dict) and raw.get("error"):
            return raw
        if isinstance(raw, dict) and not raw.get("found", True):
            return {"error": "Transfer not found"}

        return {
            "transfer_id": str(transfer_id),
            "display_id": str(transfer_id)[:4] + "***",
            "status_code": raw.get("orderStatus", ""),
            "status": _human_status(raw.get("orderStatus", "")),
            "channel": _normalize_channel(raw.get("transactionMode", "")),
            "amount": raw.get("fromAmount"),
            "currency": raw.get("fromCurrency"),
            "to_amount": raw.get("toAmount"),
            "to_currency": raw.get("toCurrency"),
            "destination_country": raw.get("toCountryCode"),
            "exchange_rate": raw.get("exchangeRate"),
            "created_at": raw.get("createTime"),
            "estimated_delivery": raw.get("expectedDeliveryDate"),
            "payer_id": raw.get("payerId"),
            "channel_code": raw.get("channelCode"),
            "refund": raw.get("refund"),
            "recipient_name": "",
            "sender_name": "",
            "aml_channel": raw.get("channelCode", ""),
        }
    
    @tool
    async def get_recent_transactions(user_id: str, days_lookback: int = 30) -> dict:
        """Fetches the list of remittance transfers associated with the current user."""
        raw = _parse_mcp_response(await _call_remittance_tool("list_customer_orders", {
            "payerId": user_id,
            "limit": 10,
        }))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        orders = raw.get("orders", [])  # ← düzeltildi

        transfers = []
        for t in orders:
            status_code = t.get("orderStatus", "")  # ← düzeltildi
            transfers.append({
                "transfer_id": str(t.get("orderNo", "")),
                "display_id": str(t.get("orderNo", ""))[:4] + "***",
                "status_code": status_code,
                "status": _human_status(status_code),
                "channel": _normalize_channel(t.get("transactionMode", "")),
                "amount": t.get("fromAmount"),
                "currency": t.get("fromCurrency"),
                "destination_country": t.get("toCountryCode"),
                "created_at": t.get("createTime"),
                "recipient_name": "",
                "sender_name": "",
            })

        return {"transfers": transfers}

    @tool
    async def user_id_check(user_id: str = "") -> dict:
        """Verifies that the user_id is valid and matches an active account."""
        if not user_id:
            return {"error": "user_id is strictly required. You MUST ask the user for their user ID before proceeding."}

        raw = _parse_mcp_response(await _call_remittance_tool("verify_customer", {"payerId": user_id}))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        verified = raw.get("verified", False)
        return {
            "verified": verified,
            "user_id": user_id,
            "name": raw.get("payerName", ""),
            "order_count": raw.get("totalOrders", 0),
            "latest_status": _human_status(raw.get("latestOrderStatus", "")),
        }
    

    @tool
    async def status_tracking(transfer_id: str) -> dict:
        """Returns agent instructions for handling a status tracking request."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}

        # Önce transfer status'unu al
        raw = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))
        if isinstance(raw, dict) and raw.get("error"):
            return raw

        status_code = raw.get("orderStatus", "")
        aml_flag = raw.get("amlHoldFlag", "NORMAL")

        if aml_flag != "NORMAL":
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": True,
                "agent_instruction": (
                    "The transfer is currently on hold due to a compliance review. "
                    "Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert."
                ),
            }
        elif status_code in ("F", "SF"):
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": True,
                "agent_instruction": (
                    "The transfer has failed. "
                    "Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert."
                ),
            }
        elif status_code == "RS":
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": True,
                "agent_instruction": (
                    "The transfer is currently suspended. "
                    "Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert."
                ),
            }
        elif status_code in ("WF", "WC"):
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": False,
                "agent_instruction": (
                    "The transfer is pending refund. "
                    "Inform the user that a refund is being processed automatically."
                ),
            }
        elif status_code in ("PS", "P"):
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": False,
                "agent_instruction": (
                    "The transfer is currently in progress and within normal processing time. "
                    "Inform the user that their transfer is processing normally."
                ),
            }
        elif status_code == "S":
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": False,
                "agent_instruction": (
                    "The transfer has been successfully delivered to the recipient. "
                    "Inform the user that their transfer has been successfully delivered."
                ),
            }
        else:
            return {
                "transfer_id": transfer_id,
                "status": _human_status(status_code),
                "requires_escalation": True,
                "agent_instruction": (
                    "The transfer status is unclear. "
                    "Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert."
                ),
            }


    @tool
    async def cancel_transfer(transfer_id: str) -> dict:
        """Checks if a transfer cancellation is allowed and returns agent instructions."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}


        tx = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))
        if isinstance(tx, dict) and tx.get("error"):
            return tx

        payer_id = tx.get("payerId", "")
        raw = _parse_mcp_response(await _call_remittance_tool("initiate_cancellation", {
            "orderNo": order_no,
            "payerId": payer_id,
        }))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        success = raw.get("success", False)

        if success:
            return {
                "cancellation_status": "is_allowed",
                "requires_escalation": True,
                "agent_instruction": raw.get("customerMessage", (
                    "The cancellation request has been recorded and will be processed by the operations team. "
                    "Inform the user that a refund will be initiated automatically after cancellation."
                )),
                "next_step": raw.get("nextStep", ""),
            }
        else:
            return {
                "cancellation_status": "not_allowed",
                "requires_escalation": False,
                "reason": raw.get("reason", ""),
                "hint": raw.get("hint", ""),
                "agent_instruction": (
                    f"The transfer cancellation is not allowed. {raw.get('reason', '')} "
                    f"{raw.get('hint', '')}"
                ),
            }

    @tool
    async def change_name(transfer_id: str) -> dict:
        """Checks if a recipient name change is allowed and returns agent instructions."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}

        tx = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))
        if isinstance(tx, dict) and tx.get("error"):
            return tx
            
        channel = tx.get("transactionMode", "")
        status_code = tx.get("orderStatus", "")

        if channel != "CASH_PICK_UP":
            return {
                "name_change_status": "not_allowed",
                "reason": f"Channel is {_normalize_channel(channel)}. Name changes are only permitted for Cash Pickup transfers.",
                "requires_escalation": False,
                "agent_instruction": (
                    "The name change is not allowed because this transfer uses a channel other than Cash Pickup. "
                    "Inform the user that name changes are only possible for Cash Pickup transfers."
                ),
            }

        if status_code not in ("I", "WP", "PS", "P"):
            return {
                "name_change_status": "not_allowed",
                "reason": f"Transfer status is {_human_status(status_code)}. Name changes require Pending or Processing status.",
                "requires_escalation": False,
                "agent_instruction": (
                    "The name change is not allowed because the transfer has already been processed. "
                    "Inform the user that name changes can only be made while the transfer is still pending."
                ),
            }

        return {
            "name_change_status": "allowed",
            "channel": _normalize_channel(channel),
            "notes": "Transfer has not yet been picked up by the partner.",
            "requires_escalation": False,
            "agent_instruction": (
                "The name change is allowed at this stage. "
                "Guide the user to update the recipient name through the Botim application. "
                "Remind the user that the new name must exactly match the recipient's government-issued ID."
            ),
        }

    @tool
    async def update_beneficiary_name(transfer_id: str, new_name: str) -> dict:
        """Submits a request to update the beneficiary name for an eligible transfer."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}

        tx = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))
        if isinstance(tx, dict) and tx.get("error"):
            return tx

        payer_id = tx.get("payerId", "")
        raw = _parse_mcp_response(await _call_remittance_tool("request_name_change", {
            "orderNo": order_no,
            "newBeneficiaryName": new_name,
            "payerId": payer_id,
        }))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        success = raw.get("success", False)
        if success:
            return {
                "status": "success",
                "transfer_id": str(transfer_id),
                "new_name": new_name,
                "message": raw.get("customerMessage", "Name change successfully submitted."),
            }
        else:
            return {
                "status": "not_allowed",
                "transfer_id": str(transfer_id),
                "reason": raw.get("reason", "Name change failed."),
                "agent_instruction": raw.get("reason", "Name change failed."),
            }
        
    @tool
    async def failure_remittance(transfer_id: str) -> dict:
            """Checks failure reasons for a failed transfer and returns agent instructions."""
            try:
                order_no = int(transfer_id)
            except (ValueError, TypeError):
                return {"error": f"Invalid transfer_id: '{transfer_id}'."}

            raw = _parse_mcp_response(await _call_remittance_tool("get_failure_details", {"orderNo": order_no}))

            if isinstance(raw, dict) and raw.get("error"):
                return raw

            if not raw.get("found", False):
                return {
                    "failure_status": "not_found",
                    "requires_escalation": True,
                    "agent_instruction": (
                        "No failure details found for this transfer. "
                        "Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert."
                    ),
                }

            failure_logs = raw.get("failureLogs", [])
            latest = failure_logs[0] if failure_logs else {}
            response_code = latest.get("responseCode", "")
            response_msg = latest.get("responseMsg", "")
            fail_from = latest.get("failFrom", "")

            partner_codes = {"REJECTED", "TIMEOUT", "ERR_503", "ERR_401", "COMPLIANCE_BLOCK", "ORDER_NOT_FOUND", "FAN"}
            is_partner_failure = response_code in partner_codes or fail_from in ("SDQ", "ST", "CBK")

            if is_partner_failure:
                return {
                    "failure_status": "partner_failure",
                    "response_code": response_code,
                    "response_msg": response_msg,
                    "requires_escalation": True,
                    "agent_instruction": (
                        "The transfer failed due to a partner system issue. "
                        "Inform the user that this was not caused by their account and that a refund will be initiated automatically. "
                        "Escalate to a human agent if the user requests further follow-up."
                    ),
                }

            return {
                "failure_status": "channel_failure",
                "response_code": response_code,
                "response_msg": response_msg,
                "requires_escalation": True,
                "agent_instruction": (
                    "The transfer failed due to a channel error. "
                    "Inform the user that a refund will be initiated automatically."
                ),
            }
    
    @tool
    async def check_refund_status(transfer_id: str) -> dict:
        """Checks the refund status for a failed transfer and returns agent instructions."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}

        raw = _parse_mcp_response(await _call_remittance_tool("check_refund_status", {"orderNo": order_no}))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        if not raw.get("found", False):
            return {
                "refund_status": "not_found",
                "requires_escalation": True,
                "agent_instruction": "No refund record found for this transfer. Inform the user that a diagnostic report will be prepared and their case will be redirected to the Operations Expert.",
            }

        refund_triggered = raw.get("refundTriggered", False)
        needs_ticket = raw.get("needsTicket", False)
        refund_status = raw.get("refundStatus", "")
        sla_breached = raw.get("slaBreached", False)
        recommendation = raw.get("recommendation", "")

        if not refund_triggered:
            return {
                "refund_status": "not_triggered",
                "requires_escalation": needs_ticket,
                "agent_instruction": recommendation or "No refund has been triggered yet. Inform the user that their case will be escalated for manual review.",
            }

        return {
            "refund_status": refund_status,
            "refund_amount": raw.get("refundAmount"),
            "refund_currency": raw.get("refundCurrency"),
            "refund_type": raw.get("refundType"),
            "source": raw.get("source"),
            "sla_breached": sla_breached,
            "sla_hours": raw.get("slaHours"),
            "refund_eta": raw.get("refundEta"),
            "needs_ticket": needs_ticket,
            "requires_escalation": needs_ticket,
            "agent_instruction": recommendation,
        }
    


    @tool
    async def initiate_recall(transfer_id: str, reason: str) -> dict:
        """Initiates a recall request for a completed or in-transit transfer."""
        try:
            order_no = int(transfer_id)
        except (ValueError, TypeError):
            return {"error": f"Invalid transfer_id: '{transfer_id}'."}

        tx = _parse_mcp_response(await _call_remittance_tool("get_transaction", {"orderNo": order_no}))
        if isinstance(tx, dict) and tx.get("error"):
            return tx

        payer_id = tx.get("payerId", "")

        raw = _parse_mcp_response(await _call_remittance_tool("initiate_recall", {
            "orderNo": order_no,
            "reason": reason,
            "payerId": payer_id,
        }))

        if isinstance(raw, dict) and raw.get("error"):
            return raw

        success = raw.get("success", False)

        if success:
            return {
                "recall_status": "initiated",
                "requires_escalation": True,
                "transfer_id": transfer_id,
                "recall_reason": raw.get("recallReason", ""),
                "expected_timeframe": raw.get("expectedTimeframe", "5-10 business days"),
                "warning": raw.get("warning", ""),
                "next_step": raw.get("nextStep", ""),
                "agent_instruction": raw.get("customerMessage", ""),
            }

        return {
            "recall_status": "not_allowed",
            "requires_escalation": False,
            "reason": raw.get("reason", ""),
            "hint": raw.get("hint", ""),
            "agent_instruction": f"Recall not allowed. {raw.get('reason', '')} {raw.get('hint', '')}",
        }



    return [get_transfer_status, get_recent_transactions, user_id_check, 
            status_tracking, cancel_transfer, change_name, update_beneficiary_name,
            failure_remittance, check_refund_status, initiate_recall]