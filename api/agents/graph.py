from langgraph.graph import StateGraph, END
from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node
from .nodes.other_agents import (
    other_agent_route_node,
    skill_resolver_node,
    skill_execution_node,
)
from api.skills.local.remittance.graph import create_remittance_graph


def route_after_guardrails(state: AgentState) -> str:
    gr = state.get("guardrail_result", {})
    if gr and gr.get("result") == "blocked":
        return "blocked"
    return "passed"


def route_after_intent(state: AgentState) -> str:
    domain = state.get("current_domain", "other_agents")
    if domain == "remittance":
        return "remittance_agent"
    return "other_agents"

def generate_mermaid_from_graph(executed_nodes: list) -> str:
    if not executed_nodes:
        return "graph TD\n  __start__:::first\n  __end__:::last\n  __start__ --> __end__\n  classDef first fill-opacity:0\n  classDef last fill:#bfb6fc"

    lines = ["graph TD", "  __start__:::first"]

    subgraphs_map = {}
    main_nodes = []

    def get_node_id(ns, node):
        return "_".join(list(ns) + [node]).replace("-", "_")

    for item in executed_nodes:
        if isinstance(item, str):
            node = item
            ns = ()
        else:
            node = item["node"]
            ns = item["ns"]

        node_id = get_node_id(ns, node)

        if ns:
            sg_name = ns[0].split(":")[0]
            if sg_name not in subgraphs_map:
                subgraphs_map[sg_name] = []
            subgraphs_map[sg_name].append((node_id, node))
        else:
            main_nodes.append((node_id, node))

    for node_id, node in main_nodes:
        lines.append(f"  {node_id}[{node}]")

    for sg_name, nodes in subgraphs_map.items():
        lines.append(f"  subgraph {sg_name}")
        for node_id, node in nodes:
            lines.append(f"    {node_id}[{node}]")
        lines.append("  end")

    lines.append("  __end__:::last")

    prev_id = "__start__"
    for item in executed_nodes:
        if isinstance(item, str):
            node_id = item.replace("-", "_")
        else:
            node_id = get_node_id(item["ns"], item["node"])

        lines.append(f"  {prev_id} --> {node_id}")
        prev_id = node_id

    lines.append(f"  {prev_id} --> __end__")

    lines.append("  classDef default fill:#f2f0ff,line-height:1.2")
    lines.append("  classDef first fill-opacity:0")
    lines.append("  classDef last fill:#bfb6fc")

    return "\n".join(lines)

def create_graph():
    workflow = StateGraph(AgentState)

    # Compile remittance subgraph (checkpointer inherited from parent at compile time)
    remittance_subgraph = create_remittance_graph().compile()

    # Nodes
    workflow.add_node("guardrails", guardrails_node)
    workflow.add_node("router", route_node)
    workflow.add_node("remittance_agent", remittance_subgraph)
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
            "remittance_agent": "remittance_agent",
            "other_agents": "other_agent_route",
        },
    )

    # Remittance subgraph → END
    workflow.add_edge("remittance_agent", END)

    # Other agents skill pipeline
    workflow.add_edge("other_agent_route", "skill_resolver")
    workflow.add_edge("skill_resolver", "skill_execution")
    workflow.add_edge("skill_execution", END)

    return workflow