"""
Main agent graph — guardrails → router → universal skill agent.

The universal skill agent (skill_agent.py) handles ALL skills regardless of domain.
No domain-family subgraphs. No manual tool dispatch.

Graph is built once at startup via create_graph(tools_map) and compiled once
with the checkpointer. On hot-reload (MCP or skills), call create_graph() again
and recompile.
"""

from langgraph.graph import StateGraph, END
from langchain_core.tools import BaseTool

from .state import AgentState
from .nodes.guardrails import guardrails_node
from .nodes.routing import route_node
from .routing import ROUTE_TO_MAIN
from .skill_agent import build_skill_graph
from api.skills.registry import registry


# ── Routing conditions ────────────────────────────────────────────────────────

def _route_after_guardrails(state: AgentState) -> str:
    gr = state.get("guardrail_result", {})
    if gr and gr.get("result") == "blocked":
        return "blocked"
    return "passed"


def _route_after_intent(state: AgentState) -> str:
    """Route to the skill subgraph or fall through to END."""
    domain = state.get("current_domain", "general")
    # All domains are handled by the universal skill subgraph
    return "skill_agent"


def _route_after_skill(state: AgentState) -> str:
    """After the skill subgraph: re-route if route_to_main was signalled."""
    if state.get("error_message") == ROUTE_TO_MAIN:
        return "router"
    return "__end__"


# ── Mermaid trace helper ──────────────────────────────────────────────────────

def generate_mermaid_from_graph(executed_nodes: list) -> str:
    if not executed_nodes:
        return (
            "graph TD\n  __start__:::first\n  __end__:::last\n"
            "  __start__ --> __end__\n"
            "  classDef first fill-opacity:0\n  classDef last fill:#bfb6fc"
        )

    lines = ["graph TD", "  __start__:::first"]
    subgraphs_map: dict[str, list] = {}
    main_nodes: list = []
    seen_ids: set[str] = set()

    def node_id(ns, node):
        return "_".join(list(ns) + [node]).replace("-", "_")

    for item in executed_nodes:
        node = item["node"] if isinstance(item, dict) else item
        ns = item.get("ns", ()) if isinstance(item, dict) else ()
        ntype = item.get("type", "default") if isinstance(item, dict) else "default"

        if node == "tools":
            continue

        nid = node_id(ns, node)
        if ns:
            sg = ns[0].split(":")[0]
            subgraphs_map.setdefault(sg, [])
            if nid not in seen_ids:
                subgraphs_map[sg].append((nid, node, ntype))
                seen_ids.add(nid)
        else:
            if nid not in seen_ids:
                main_nodes.append((nid, node, ntype))
                seen_ids.add(nid)

    for nid, node, ntype in main_nodes:
        label = f"🔧 {node}" if ntype == "tool_call" else node
        cls = ":::tool" if ntype == "tool_call" else ""
        lines.append(f"  {nid}[{label}]{cls}")

    for sg, nodes in subgraphs_map.items():
        lines.append(f"  subgraph {sg}")
        for nid, node, ntype in nodes:
            label = f"🔧 {node}" if ntype == "tool_call" else node
            cls = ":::tool" if ntype == "tool_call" else ""
            lines.append(f"    {nid}[{label}]{cls}")
        lines.append("  end")

    lines.append("  __end__:::last")

    prev = "__start__"
    for item in executed_nodes:
        node = item["node"] if isinstance(item, dict) else item
        ns = item.get("ns", ()) if isinstance(item, dict) else ()
        if node == "tools":
            continue
        nid = node_id(ns, node)
        lines.append(f"  {prev} --> {nid}")
        prev = nid
    lines.append(f"  {prev} --> __end__")

    lines += [
        "  classDef default fill:#f2f0ff,line-height:1.2",
        "  classDef first fill-opacity:0",
        "  classDef last fill:#bfb6fc",
        "  classDef tool fill:#fff3cd,stroke:#f0ad4e,color:#333",
    ]
    return "\n".join(lines)


# ── Graph factory ─────────────────────────────────────────────────────────────

def create_graph(tools_map: dict[str, BaseTool]) -> StateGraph:
    """
    Build the main agent graph.

    Args:
        tools_map: unified tool map from mcp_loader.get_tools_map()

    Returns:
        Uncompiled StateGraph. Compile with a checkpointer before use.
    """
    # Build and compile the universal skill subgraph
    skill_subgraph = build_skill_graph(tools_map).compile()

    workflow = StateGraph(AgentState)

    workflow.add_node("guardrails", guardrails_node)
    workflow.add_node("router", route_node)
    workflow.add_node("skill_agent", skill_subgraph)

    workflow.set_entry_point("guardrails")

    workflow.add_conditional_edges(
        "guardrails",
        _route_after_guardrails,
        {"blocked": END, "passed": "router"},
    )

    workflow.add_conditional_edges(
        "router",
        _route_after_intent,
        {"skill_agent": "skill_agent"},
    )

    workflow.add_conditional_edges(
        "skill_agent",
        _route_after_skill,
        {"router": "router", "__end__": END},
    )

    return workflow
