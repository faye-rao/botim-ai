from langgraph.graph import StateGraph, END
from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node
from .utils import skill_agent
from .routing import ROUTE_TO_MAIN
from .skill_oriented_remittance import create_skill_oriented_remittance_graph
from api.skills.registry import registry


def route_after_guardrails(state: AgentState) -> str:
    gr = state.get("guardrail_result", {})
    if gr and gr.get("result") == "blocked":
        return "blocked"
    return "passed"


def route_after_intent(state: AgentState) -> str:
    domain = state.get("current_domain", "general")
    skill_def = registry.get_skill(domain)
    
    # Remittance is handled by the skill-oriented agent (bypasses old subgraph)
    if domain == "remittance" or (skill_def and skill_def.metadata.get("domain") == "remittance"):
        return "skill_remittance"
        
    if domain in registry.get_subgraph_skills():
        return domain
    return "skill_agent"


def route_after_to_main(state: AgentState) -> str:
    """After a subgraph skill exits, check if it requested re-routing."""
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "router"
    return "__end__"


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

    # ── Dynamic subgraph skill nodes from registry (exclude remittance) ───────
    subgraph_skills = {
        name: sd
        for name, sd in registry.get_subgraph_skills().items()
        if name != "remittance"  # bypassed — handled by skill_remittance
    }
    for name, skill_def in subgraph_skills.items():
        workflow.add_node(name, skill_def.subgraph)

    # ── Skill-oriented remittance agent (replaces old remittance subgraph) ────
    skill_remittance_compiled = create_skill_oriented_remittance_graph().compile()
    workflow.add_node("skill_remittance", skill_remittance_compiled)

    # ── Core pipeline nodes ───────────────────────────────────────────────────
    workflow.add_node("guardrails", guardrails_node)
    workflow.add_node("router", route_node)
    workflow.add_node("skill_agent", skill_agent)

    # ── Entry ─────────────────────────────────────────────────────────────────
    workflow.set_entry_point("guardrails")

    # ── Guardrails → blocked | passed ────────────────────────────────────────
    workflow.add_conditional_edges(
        "guardrails",
        route_after_guardrails,
        {"blocked": END, "passed": "router"},
    )

    # ── Router → skill_remittance | other subgraphs | standard skill pipeline ─
    route_targets = {name: name for name in subgraph_skills}
    route_targets["skill_remittance"] = "skill_remittance"
    route_targets["skill_agent"] = "skill_agent"

    workflow.add_conditional_edges("router", route_after_intent, route_targets)

    # ── Subgraph skills → re-route or END ────────────────────────────────────
    for name in subgraph_skills:
        workflow.add_conditional_edges(
            name,
            route_after_to_main,
            {"router": "router", "__end__": END},
        )

    # ── Skill-oriented remittance → re-route or END ──────────────────────────
    workflow.add_conditional_edges(
        "skill_remittance",
        route_after_to_main,
        {"router": "router", "__end__": END},
    )

    # ── Standard skill agent → END ──────────────────────────────────────────
    workflow.add_edge("skill_agent", END)

    return workflow