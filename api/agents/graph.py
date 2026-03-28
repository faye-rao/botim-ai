from langgraph.graph import StateGraph, END

from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node, skill_resolver_node
from .nodes.execution import skill_execution_node

def route_after_guardrails(state: AgentState) -> str:
    """Conditional edge from guardrails_node."""
    gr = state.get("guardrail_result", {})
    if gr and gr.get("result") == "blocked":
        return "blocked"
    return "passed"

def create_graph():
    """Builds the skill-based, single-linear-path StateGraph."""
    workflow = StateGraph(AgentState)
    
    # 1. Add nodes
    workflow.add_node("guardrails_node", guardrails_node)
    workflow.add_node("route_node", route_node)
    workflow.add_node("skill_resolver", skill_resolver_node)
    workflow.add_node("skill_execution_node", skill_execution_node)
    
    # 2. Add edges
    workflow.set_entry_point("guardrails_node")
    
    # Conditional edge after guardrails
    workflow.add_conditional_edges(
        "guardrails_node",
        route_after_guardrails,
        {
            "blocked": END,
            "passed": "route_node"
        }
    )
    
    # Linear progressive flow
    workflow.add_edge("route_node", "skill_resolver")
    workflow.add_edge("skill_resolver", "skill_execution_node")
    workflow.add_edge("skill_execution_node", END)
    
    return workflow
