from langgraph.graph import StateGraph, END
from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node
from .nodes.other_agents import (
    other_agent_route_node,
    skill_resolver_node,
    skill_execution_node,
)


def route_after_guardrails(state: AgentState) -> str:
    gr = state.get("guardrail_result", {})
    if gr and gr.get("result") == "blocked":
        return "blocked"
    return "passed"


def route_after_intent(state: AgentState) -> str:
    domain = state.get("current_domain", "other_agents")
    if domain == "remittance_agent":
        return "remittance_agent"
    return "other_agents"

def generate_mermaid_from_graph(compiled_graph) -> str:
    """
    Compiled LangGraph'ı Mermaid graph TD formatına çevirir.
    """
    lines = ["graph TD"]
    graph = compiled_graph.get_graph()

    # Nodes
    for node_id in graph.nodes:
        if node_id == "__start__":
            lines.append('    START([START])')
        elif node_id == "__end__":
            lines.append('    END([END])')
        else:
            lines.append(f'    {node_id}["{node_id}"]')

    # Edges
    for edge in graph.edges:
        src = "START" if edge.source == "__start__" else edge.source
        tgt = "END" if edge.target == "__end__" else edge.target

        # Conditional edge'lerde edge.data label içerir (örn: "blocked", "passed")
        label = getattr(edge, 'data', None)
        if label and isinstance(label, str):
            lines.append(f'    {src} -->|{label}| {tgt}')
        else:
            lines.append(f'    {src} --> {tgt}')

    return "\n".join(lines)



def generate_mermaid_from_graph(compiled_graph) -> str:
    return compiled_graph.get_graph().draw_mermaid()


def create_graph():
    workflow = StateGraph(AgentState)

    # Nodes
    workflow.add_node("guardrails", guardrails_node)
    workflow.add_node("router", route_node)
    # workflow.add_node("remittance_agent", remittance_agent_node)  # TODO: implement
    workflow.add_node("other_agent_route", other_agent_route_node)
    workflow.add_node("skill_resolver", skill_resolver_node)
    workflow.add_node("skill_execution", skill_execution_node)

    # Entry
    workflow.set_entry_point("guardrails")

    # Guardrails → blocked or passed
    workflow.add_conditional_edges(
        "guardrails",
        route_after_guardrails,
        {
            "blocked": END,
            "passed": "router",
        },
    )

    # Router → remittance_agent or other_agents
    workflow.add_conditional_edges(
        "router",
        route_after_intent,
        {
            # "remittance_agent": "remittance_agent",  # TODO: uncomment when ready
            "remittance_agent": END,  # temporary: end until remittance is implemented
            "other_agents": "other_agent_route",
        },
    )

    # Other agents skill pipeline
    workflow.add_edge("other_agent_route", "skill_resolver")
    workflow.add_edge("skill_resolver", "skill_execution")
    workflow.add_edge("skill_execution", END)

    return workflow