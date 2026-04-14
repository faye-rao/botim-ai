from langgraph.graph import StateGraph, END
from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node, resolve_handler, register_subgraph_family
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
    """Route to the correct handler node — uses the same resolve_handler
    function as the SKILL LOCK / loop guard in route_node."""
    domain = state.get("current_domain", "general")
    return resolve_handler(domain)


def route_after_to_main(state: AgentState) -> str:
    err = state.get("error_message")
    
    skill_name = state.get("active_skill_name")
    current_skill = state.get("active_skill")
    if skill_name and (not current_skill or current_skill.get("name") != skill_name):
        skill_def = registry.get_skill(skill_name)
        if skill_def:
            state["active_skill"] = {
                "name": skill_def.name,
                "body": skill_def.body,
                "allowed_tools": skill_def.allowed_tools,
            }
    
    if err == ROUTE_TO_MAIN:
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

    seen_ids = set()

    for item in executed_nodes:
        if isinstance(item, str):
            node = item
            ns = ()
            node_type = "default"
        else:
            node = item["node"]
            ns = item["ns"]
            node_type = item.get("type", "default")

        # tools node'unu gizle — tool_call node'ları zaten gösteriyor
        if node == "tools":
            continue

        node_id = get_node_id(ns, node)

        if ns:
            sg_name = ns[0].split(":")[0]
            if sg_name not in subgraphs_map:
                subgraphs_map[sg_name] = []
            if node_id not in seen_ids:
                subgraphs_map[sg_name].append((node_id, node, node_type))
                seen_ids.add(node_id)
        else:
            if node_id not in seen_ids:
                main_nodes.append((node_id, node, node_type))
                seen_ids.add(node_id)

    for node_id, node, node_type in main_nodes:
        if node_type == "tool_call":
            lines.append(f"  {node_id}[🔧 {node}]:::tool")
        else:
            lines.append(f"  {node_id}[{node}]")

    for sg_name, nodes in subgraphs_map.items():
        lines.append(f"  subgraph {sg_name}")
        for node_id, node, node_type in nodes:
            if node_type == "tool_call":
                lines.append(f"    {node_id}[🔧 {node}]:::tool")
            else:
                lines.append(f"    {node_id}[{node}]")
        lines.append("  end")

    lines.append("  __end__:::last")

    prev_id = "__start__"
    for item in executed_nodes:
        if isinstance(item, str):
            node = item
            ns = ()
        else:
            node = item["node"]
            ns = item["ns"]

        # tools node'unu edge'den de atla
        if node == "tools":
            continue

        node_id = get_node_id(ns, node)
        lines.append(f"  {prev_id} --> {node_id}")
        prev_id = node_id

    lines.append(f"  {prev_id} --> __end__")
    lines.append("  classDef default fill:#f2f0ff,line-height:1.2")
    lines.append("  classDef first fill-opacity:0")
    lines.append("  classDef last fill:#bfb6fc")
    lines.append("  classDef tool fill:#fff3cd,stroke:#f0ad4e,color:#333")
    return "\n".join(lines)


def create_graph():
    workflow = StateGraph(AgentState)

    # ── Collect all subgraph handler nodes ─────────────────────────────────────
    # 1. Registry-based subgraph skills (type=subgraph with compiled subgraph)
    subgraph_skills = registry.get_subgraph_skills()
    for name, skill_def in subgraph_skills.items():
        workflow.add_node(name, skill_def.subgraph)

    # 2. Domain-family subgraphs (e.g. skill_remittance handles all remittance skills)
    #    Register each family and add its compiled handler node.
    _FAMILY_HANDLERS = {
        "remittance": create_skill_oriented_remittance_graph().compile(),
        # Add future families here: "payments": create_payments_graph().compile(),
    }
    for family, compiled in _FAMILY_HANDLERS.items():
        node_name = f"skill_{family}"
        register_subgraph_family(family)
        workflow.add_node(node_name, compiled)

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

    # ── Router → handler nodes ───────────────────────────────────────────────
    # Build the target map from all possible handler return values
    all_handlers = set()
    for sd in registry.catalog.values():
        all_handlers.add(resolve_handler(sd.name))
    all_handlers.add("skill_agent")  # always present

    route_targets = {h: h for h in all_handlers}
    workflow.add_conditional_edges("router", route_after_intent, route_targets)

    # ── Subgraph handlers → re-route or END ──────────────────────────────────
    # Every subgraph node (both registry-based and family-based) can signal
    # re-routing via route_to_main.
    subgraph_nodes = set(subgraph_skills.keys())
    subgraph_nodes.update(f"skill_{f}" for f in _FAMILY_HANDLERS)

    for node_name in subgraph_nodes:
        workflow.add_conditional_edges(
            node_name,
            route_after_to_main,
            {"router": "router", "__end__": END},
        )

    # ── Standard skill agent → END ───────────────────────────────────────────
    workflow.add_edge("skill_agent", END)

    return workflow