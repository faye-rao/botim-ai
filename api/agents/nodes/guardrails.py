import time

from langchain_core.messages import AIMessage, HumanMessage
from ..state import AgentState
from ..guardrails_adapter import (
    run_layer1_checks,
    run_layer2_llm_classifier,
    get_blocked_response,
    SUSPICIOUS_KEYWORDS,
)


class GuardrailConfig:
    def __init__(self):
        self.enabled = True
        self.layer1_enabled = True
        self.layer2_enabled = True


guardrail_config = GuardrailConfig()


async def guardrails_node(state: AgentState) -> dict:
    """
    LangGraph node — full guardrail pipeline (Layer 1 + Layer 2).

    Runs on graph entry (first message). Resumed messages are already
    checked at the API boundary via check_user_message().
    """
    if not state.get("messages"):
        return {"guardrail_result": {"result": "passed"}}

    last_message = state["messages"][-1]
    if not isinstance(last_message, HumanMessage):
        return {"guardrail_result": {"result": "passed"}}

    user_text = last_message.content

    if not guardrail_config.enabled:
        return {"guardrail_result": {"result": "passed", "latency_ms": 0}}

    start_time = time.time()

    if guardrail_config.layer1_enabled:
        l1_res = run_layer1_checks(user_text)
        if l1_res["result"] == "blocked":
            l1_res["latency_ms"] = int((time.time() - start_time) * 1000)
            return {
                "guardrail_result": l1_res,
                "messages": [AIMessage(content=get_blocked_response(l1_res.get("category", "unknown")))],
            }

    if guardrail_config.layer2_enabled:
        if any(kw in user_text.lower() for kw in SUSPICIOUS_KEYWORDS):
            l2_res = await run_layer2_llm_classifier(user_text)
            if l2_res["result"] == "blocked":
                l2_res["latency_ms"] = int((time.time() - start_time) * 1000)
                return {
                    "guardrail_result": l2_res,
                    "messages": [AIMessage(content=get_blocked_response(l2_res.get("category", "unknown")))],
                }

    latency_ms = int((time.time() - start_time) * 1000)
    return {"guardrail_result": {"result": "passed", "latency_ms": latency_ms}}
