"""
MCP Server Tool Discovery & Health Check
-----------------------------------------
Connects to the Remittance MCP server, lists every tool it exposes,
cross-references them against our local wrappers, and runs a
lightweight smoke test to confirm the connection is alive.

Usage:
    python -m api.tests.mcp.test_mcp_discovery
    python -m api.tests.mcp.test_mcp_discovery --smoke     # include live tool call
"""

from __future__ import annotations
import asyncio
import json
import sys

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

# ── Colour helpers ─────────────────────────────────────────────────────────────
R = "\033[0m"
B = "\033[1m"
D = "\033[2m"
RED = "\033[91m"
GRN = "\033[92m"
YLW = "\033[93m"
BLU = "\033[94m"
MAG = "\033[95m"
CYN = "\033[96m"


def sep(text: str, ch: str = "━", w: int = 68) -> None:
    print(f"\n{CYN}{ch * w}{R}\n  {B}{text}{R}\n{CYN}{ch * w}{R}")


def ok(msg: str) -> None:
    print(f"  {GRN}✔  {msg}{R}")


def warn(msg: str) -> None:
    print(f"  {YLW}⚠  {msg}{R}")


def err(msg: str) -> None:
    print(f"  {RED}✘  {msg}{R}")


def info(msg: str) -> None:
    print(f"  {D}   {msg}{R}")


# ── Config (mirrors mcp_manager.py) ───────────────────────────────────────────
from api.skills.mcp_manager import (  # noqa: E402
    REMITTANCE_MCP_TOKEN,
    REMITTANCE_MCP_URL,
    build_remittance_tools,
)

# Tools we have wrapped locally — used for gap analysis
WRAPPED_TOOL_NAMES: set[str] = {t.name for t in build_remittance_tools()}

# ── Core helpers ───────────────────────────────────────────────────────────────


def _http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        headers={"Authorization": REMITTANCE_MCP_TOKEN},
        timeout=httpx.Timeout(30.0, read=120.0),
        verify=False,  # nosec B501
    )


async def fetch_raw_tools() -> list[dict]:
    """Return raw tool definitions straight from the MCP server."""
    async with (
        _http_client() as http_client,
        streamable_http_client(REMITTANCE_MCP_URL, http_client=http_client) as (
            read,
            write,
            _,
        ),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        result = await session.list_tools()
        return result.tools  # list[mcp.types.Tool]


async def call_tool(tool_name: str, params: dict):
    """Call a single MCP tool directly (no wrapper logic)."""
    async with (
        _http_client() as http_client,
        streamable_http_client(REMITTANCE_MCP_URL, http_client=http_client) as (
            read,
            write,
            _,
        ),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        return await session.call_tool(tool_name, params)


# ── Sections ───────────────────────────────────────────────────────────────────


async def section_connectivity() -> bool:
    """Ping the server by fetching the tool list."""
    sep("1 · Connectivity Check")
    print(f"  URL   : {BLU}{REMITTANCE_MCP_URL}{R}")
    print(f"  Token : {D}{REMITTANCE_MCP_TOKEN[:18]}…{R}")
    try:
        tools = await fetch_raw_tools()
        ok(f"Connected — server returned {B}{len(tools)}{R}{GRN} tool(s){R}")
        return True
    except Exception as exc:
        err(f"Connection failed: {exc}")
        return False


async def section_tool_catalog(tools: list) -> None:
    """Print every tool the server exposes with its schema."""
    sep("2 · Server Tool Catalog")
    for i, t in enumerate(tools, 1):
        wrapped = t.name in WRAPPED_TOOL_NAMES
        badge = f"{GRN}[wrapped]{R}" if wrapped else f"{YLW}[not wrapped]{R}"
        print(f"\n  {B}{i:>2}. {t.name}{R}  {badge}")

        desc = getattr(t, "description", "") or ""
        if desc:
            for line in desc.strip().splitlines():
                info(line)

        schema = getattr(t, "inputSchema", None)
        if schema:
            props = schema.get("properties", {})
            req = set(schema.get("required", []))
            if props:
                info(f"Parameters ({len(props)}):")
                for field, meta in props.items():
                    r_mark = f"{RED}*{R}" if field in req else " "
                    ftype = meta.get("type", "?")
                    fdesc = meta.get("description", "")
                    print(f"      {r_mark} {B}{field}{R}: {ftype}  {D}{fdesc[:80]}{R}")


async def section_gap_analysis(server_tools: list) -> None:
    """Compare server tools vs our wrappers."""
    sep("3 · Gap Analysis")

    server_names = {t.name for t in server_tools}
    extra_server = server_names - WRAPPED_TOOL_NAMES  # server has, we don't wrap
    extra_wrapped = WRAPPED_TOOL_NAMES - server_names  # we wrap, server doesn't have

    print(f"\n  {B}Server tools   :{R} {len(server_names)}")
    print(f"  {B}Wrapped locally:{R} {len(WRAPPED_TOOL_NAMES)}")

    if not extra_server and not extra_wrapped:
        ok(
            "Perfect parity — every server tool is wrapped and every wrapper has a server tool."
        )
        return

    if extra_server:
        warn(f"{len(extra_server)} server tool(s) have NO local wrapper:")
        for name in sorted(extra_server):
            print(f"      {YLW}• {name}{R}")

    if extra_wrapped:
        warn(f"{len(extra_wrapped)} local wrapper(s) have NO matching server tool:")
        for name in sorted(extra_wrapped):
            print(f"      {RED}• {name}{R}")


async def section_smoke_test(server_tools: list) -> None:
    """Call a lightweight, read-only tool to prove round-trip works."""
    sep("4 · Smoke Test  (live call)")

    # Pick `verify_customer` if available — safe, read-only, tiny payload
    SMOKE_TOOL = "verify_customer"
    SMOKE_PARAMS = {"payerId": "smoke-test-probe-000"}

    names = {t.name for t in server_tools}
    if SMOKE_TOOL not in names:
        # Fall back to list_customer_orders if verify_customer absent
        SMOKE_TOOL = "list_customer_orders"
        SMOKE_PARAMS = {"payerId": "smoke-test-probe-000", "limit": 1}

    if SMOKE_TOOL not in names:
        warn("No suitable read-only tool found for smoke test — skipping.")
        return

    print(f"  Calling {B}{SMOKE_TOOL}{R} with params: {SMOKE_PARAMS}")
    try:
        result = await call_tool(SMOKE_TOOL, SMOKE_PARAMS)
        # result is mcp.types.CallToolResult — content is list of ContentBlock
        raw_text = ""
        for block in result.content:
            if hasattr(block, "text"):
                raw_text = block.text
                break

        try:
            parsed = json.loads(raw_text)
            ok("Got a valid JSON response from server")
            # Pretty-print first 400 chars
            pretty = json.dumps(parsed, indent=2)
            snippet = pretty[:400] + ("…" if len(pretty) > 400 else "")
            for line in snippet.splitlines():
                info(line)
        except json.JSONDecodeError:
            ok(f"Got response (not JSON): {raw_text[:200]}")

    except Exception as exc:
        err(f"Smoke test failed: {exc}")
        import traceback

        traceback.print_exc()


async def section_wrapper_summary() -> None:
    """List all locally-wrapped tools for reference."""
    sep("5 · Local Wrapper Summary  (mcp_manager.py)")
    tools = build_remittance_tools()
    for i, t in enumerate(tools, 1):
        sig = getattr(t, "args_schema", None)
        fields = list(sig.schema().get("properties", {}).keys()) if sig else []
        print(f"  {i:>2}. {B}{t.name}{R}  {D}params: {fields}{R}")


# ── Entry point ────────────────────────────────────────────────────────────────


async def main(run_smoke: bool = False) -> None:
    sep("Remittance MCP  ·  Discovery & Health Check", "═")

    alive = await section_connectivity()
    if not alive:
        err("Cannot reach server — aborting remaining checks.")
        sys.exit(1)

    server_tools = await fetch_raw_tools()

    await section_tool_catalog(server_tools)
    await section_gap_analysis(server_tools)

    if run_smoke:
        await section_smoke_test(server_tools)
    else:
        sep("4 · Smoke Test  (live call)")
        warn("Skipped — pass --smoke to run a live tool call")

    await section_wrapper_summary()

    sep("Done", "═")


if __name__ == "__main__":
    smoke = "--smoke" in sys.argv
    asyncio.run(main(run_smoke=smoke))
