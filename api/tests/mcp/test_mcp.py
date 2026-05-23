"""
MCP server discovery and connectivity test.

Usage:
    python -m api.tests.mcp.test_mcp           # discovery only
    python -m api.tests.mcp.test_mcp --smoke   # live tool call on first tool
"""

from __future__ import annotations
import asyncio
from pathlib import Path
import sys

# Load .env before any api imports so env vars are available to mcp_loader
_root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(_root))

from dotenv import load_dotenv  # noqa: E402

_env_path = _root / "api" / ".env"
loaded = load_dotenv(_env_path, override=True)
if not loaded:
    print(f"Warning: .env not found at {_env_path}")

from langchain_mcp_adapters.client import MultiServerMCPClient  # noqa: E402

from api.core.mcp_loader import _build_client_config, load_server_configs  # noqa: E402
from api.skills.token_manager import token_manager  # noqa: E402


async def discover():
    server_configs = load_server_configs()
    if not server_configs:
        print("No MCP servers configured in api/mcp_servers.json")
        return

    # Acquire the CS connector bearer token before building the client config
    # so that _auth: dynamic_bearer servers get a valid Authorization header.
    print("Acquiring access token...")
    await token_manager.start()
    if token_manager.token:
        print(f"Token acquired (prefix: {token_manager.token[:20]}...)\n")
    else:
        print("No token acquired — proceeding without Authorization header.\n")

    client_cfg = _build_client_config(server_configs)

    if not client_cfg:
        print("All servers were skipped (missing env vars). Check api/.env.")
        print(f"Raw server entries: {list(server_configs.keys())}")
        return

    print(f"Configured servers: {list(client_cfg.keys())}\n")

    client = MultiServerMCPClient(client_cfg)
    tools = await client.get_tools()

    print(f"Total tools discovered: {len(tools)}\n")
    sorted_tools = sorted(tools, key=lambda x: x.name)
    col1 = max((len(t.name) for t in sorted_tools), default=4)
    descs = [
        (t.description or "").replace("\n", " ").replace("\r", "") for t in sorted_tools
    ]
    col2 = max((len(d) for d in descs), default=11)
    header = f"| {'Tool':<{col1}} | {'Description':<{col2}} |"
    sep = f"|{'-' * (col1 + 2)}|{'-' * (col2 + 2)}|"
    print(header)
    print(sep)
    for t, desc in zip(sorted_tools, descs):
        print(f"| {t.name:<{col1}} | {desc:<{col2}} |")

    if "--smoke" in sys.argv and tools:
        target = sorted(tools, key=lambda x: x.name)[0]
        print(f"\n── Smoke: calling {target.name} ──")
        try:
            result = await target.ainvoke({})
            print(f"Result: {result}")
        except Exception as e:
            print(f"Error: {e}")

    await token_manager.stop()


if __name__ == "__main__":
    asyncio.run(discover())
