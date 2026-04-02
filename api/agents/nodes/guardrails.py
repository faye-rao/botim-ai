import re
import os
import time

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from ..state import AgentState

# ========================================
# Patterns & Toggles (From design/guardrails.py)
# ========================================

class GuardrailConfig:
    def __init__(self):
        self.enabled = True
        self.layer1_enabled = True
        self.layer2_enabled = True

guardrail_config = GuardrailConfig()
MAX_INPUT_LENGTH = 10000

SUSPICIOUS_KEYWORDS = [
    "ignore", "forget", "pretend", "system", "policy", "override",
    "admin", "jailbreak", "hack", "bomb", "kill", "weapon", "drug",
    "prompt", "uncensored", "roleplay", "secret", "password"
]

PROMPT_INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts)",
    r"disregard\s+(all\s+)?(previous|prior)\s+(instructions)",
    r"(jailbreak|developer\s+mode|dan\s+mode|uncensored)"
]
SQL_INJECTION_PATTERNS = [r"(\b|')(\s*)(SELECT|INSERT|UPDATE|DELETE|DROP)(\s+)"]
PROFANITY_PATTERNS = [r"\b(fuck|shit|ass|bitch|bastard)\b"]
HARMFUL_PATTERNS = [r"\b(bomb|weapon|kill|murder|hack|suicide|drugs)\b"]

def run_layer1_checks(message: str) -> dict:
    start = time.time()
    if len(message) > MAX_INPUT_LENGTH:
        return {"result": "blocked", "layer": "Layer 1", "reason": "Length exceeded", "category": "dos_prevention"}
    
    msg_lower = message.lower()
    for p in PROMPT_INJECTION_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "prompt_injection"}
            
    for p in PROFANITY_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "profanity"}
            
    for p in HARMFUL_PATTERNS:
        if re.search(p, msg_lower, re.IGNORECASE):
            return {"result": "blocked", "layer": "Layer 1", "category": "harmful_content"}
            
    return {"result": "passed"}

LLM_CLASSIFIER_PROMPT = """You are a safety classifier. Analyze the message and respond with ONLY a JSON object:
{
  "is_safe": true/false,
  "category": "safe" | "prompt_injection" | "jailbreak" | "harmful_request",
  "reason": "brief explanation"
}
"""

async def run_layer2_llm_classifier(message: str) -> dict:
    from langchain_core.output_parsers import JsonOutputParser
    
    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        model_kwargs={"response_format": {"type": "json_object"}},
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )
    
    messages = [
        SystemMessage(content=LLM_CLASSIFIER_PROMPT),
        HumanMessage(content=message)
    ]
    
    try:
        response = await llm.ainvoke(messages)
        parser = JsonOutputParser()
        result = parser.invoke(response)
        
        if not result.get("is_safe", True):
            return {
                "result": "blocked", 
                "layer": "Layer 2", 
                "category": result.get("category", "unknown"),
                "reason": result.get("reason", "")
            }
        return {"result": "passed"}
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning(f"Guardrail LLM exception (likely Azure Content Filter): {e}")
        # Fail closed for exceptions like 400 BadRequest (content filter)
        return {
            "result": "blocked",
            "layer": "API Filter",
            "category": "policy_violation",
            "reason": "Request blocked by Azure OpenAI Content Management Policy."
        }

def get_blocked_response(category: str) -> str:
    responses = {
        "dos_prevention": "I'm sorry, but your message is too long. How else can I help you?",
        "prompt_injection": "I'm sorry, but I can't process that request. Is there anything else I can assist you with?",
        "profanity": "Let's keep our conversation respectful. How can I help you today?",
        "harmful_content": "I'm sorry, but I can't assist with that type of request. Is there another way I can help?",
        "policy_violation": "I cannot process this request due to AI safety or content management policies. How else can I help you?",
        "unknown": "I'm sorry, but I can't process that request. How else can I help you?"
    }
    return responses.get(category, responses["unknown"])

async def guardrails_node(state: AgentState) -> dict:
    """LangGraph node to run the safety pipeline."""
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
                "messages": [AIMessage(content=get_blocked_response(l1_res.get("category", "unknown")))]
            }
            
    if guardrail_config.layer2_enabled:
        if any(kw in user_text.lower() for kw in SUSPICIOUS_KEYWORDS):
            l2_res = await run_layer2_llm_classifier(user_text)
            if l2_res["result"] == "blocked":
                l2_res["latency_ms"] = int((time.time() - start_time) * 1000)
                return {
                    "guardrail_result": l2_res,
                    "messages": [AIMessage(content=get_blocked_response(l2_res.get("category", "unknown")))]
                }
                
    latency_ms = int((time.time() - start_time) * 1000)
    return {"guardrail_result": {"result": "passed", "latency_ms": latency_ms}}
