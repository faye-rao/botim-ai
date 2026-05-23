"""
MCP loader — owns the MultiServerMCPClient lifecycle.

Two independent reload triggers:
  - reload_mcp()    : re-read mcp_servers.json, reconnect all servers, rebuild tool map
  - reload_skills() : re-scan skills/local/, validate declared tools against tool map

Adding a new MCP server  → edit mcp_servers.json, call POST /admin/reload/mcp
Adding a new skill       → drop SKILL.md folder, call POST /admin/reload/skills
"""

from __future__ import annotations
import asyncio
import json
import logging
import os
from pathlib import Path
import re

from langchain_core.tools import BaseTool
from langchain_mcp_adapters.client import MultiServerMCPClient

logger = logging.getLogger(__name__)

_CONFIG_PATH = Path(__file__).parent.parent / "mcp_servers.json"

# ── Module-level state ────────────────────────────────────────────────────────
_client: MultiServerMCPClient | None = None
_tools_map: dict[str, BaseTool] = {}


# ── Config helpers ────────────────────────────────────────────────────────────


def _interpolate(value):
    """Recursively replace ${VAR} with env var values in strings."""
    if isinstance(value, dict):
        return {k: _interpolate(v) for k, v in value.items()}
    if isinstance(value, str):
        return re.sub(r"\$\{([^}]+)\}", lambda m: os.getenv(m.group(1), ""), value)
    return value


def load_server_configs(path: Path = _CONFIG_PATH) -> dict:
    """Read mcp_servers.json and substitute ${ENV_VAR} placeholders."""
    if not path.exists():
        logger.warning(
            "mcp_servers.json not found at %s — no MCP servers configured", path
        )
        return {}
    with path.open(encoding="utf-8") as f:
        raw = json.load(f)
    return _interpolate(raw)


def _build_client_config(server_configs: dict) -> dict:
    """
    Produce the dict MultiServerMCPClient expects.

    Skips any server whose URL is empty or missing after env-var interpolation
    and logs a clear warning — avoids httpx.UnsupportedProtocol at runtime.

    Injects the live CS connector bearer token (from token_manager) for servers
    marked with "_auth": "dynamic_bearer".

    Internal-only keys prefixed with '_' are stripped before passing to the client.
    """
    from api.skills.token_manager import token_manager

    result = {}
    for name, cfg in server_configs.items():
        url = cfg.get("url", "")
        if not url or not url.startswith(("http://", "https://")):
            logger.warning(
                "MCP server '%s' skipped — URL is empty or invalid: %r. "
                "Check that the corresponding env var is set in .env.",
                name,
                url,
            )
            continue

        entry = {k: v for k, v in cfg.items() if not k.startswith("_")}
        headers = dict(entry.get("headers", {}))

        if cfg.get("_auth") == "dynamic_bearer" and token_manager.token:
            headers["Authorization"] = f"Bearer {token_manager.token}"

        entry["headers"] = headers
        result[name] = entry

    return result


# ── Client lifecycle ──────────────────────────────────────────────────────────


async def _discover_one(name: str, config: dict) -> tuple[str, list[BaseTool]]:
    """Discover tools from a single MCP server (used by asyncio.gather)."""
    logger.info("Discovering tools from MCP server: %s", name)
    single_client = MultiServerMCPClient({name: config})
    tools = await single_client.get_tools()
    logger.info("Successfully discovered %d tools from %s", len(tools), name)
    return name, tools


async def _open_client(
    server_configs: dict,
) -> tuple[MultiServerMCPClient | None, dict[str, BaseTool]]:
    """Create a MultiServerMCPClient and discover tools.

    We attempt to discover tools from all configured servers in parallel.
    If one server fails (e.g. 401 or network error), we log the error but
    continue discovering from others so that the agent isn't completely crippled.
    """
    if not server_configs:
        return None, {}

    client_cfg = _build_client_config(server_configs)
    all_mcp_tools = {}

    # Discover all servers in parallel
    results = await asyncio.gather(
        *[_discover_one(name, config) for name, config in client_cfg.items()],
        return_exceptions=True,
    )

    for i, result in enumerate(results):
        name = list(client_cfg.keys())[i]
        if isinstance(result, Exception):
            exc = result
            if "401" in str(exc):
                logger.error(
                    "CRITICAL AUTH ERROR: MCP server '%s' rejected credentials "
                    "(401 Unauthorized). Check your tokens or .env variables.",
                    name,
                )
            else:
                logger.error(
                    "Failed to discover tools from MCP server '%s': %s", name, exc
                )
        else:
            _, tools = result
            for t in tools:
                all_mcp_tools[t.name] = t

    if not all_mcp_tools:
        logger.warning("No MCP tools could be discovered from any server.")
        return None, {}

    # Return a multi-server client for the actual execution
    client = MultiServerMCPClient(client_cfg)
    logger.info(
        "MCP discovery complete — %d tools discovered in total", len(all_mcp_tools)
    )
    return client, all_mcp_tools


async def _close_client():
    global _client
    # MultiServerMCPClient 0.1.0+ has no explicit close — sessions are per-call.
    _client = None


def _merge_tools(mcp_tools: dict[str, BaseTool]) -> dict[str, BaseTool]:
    """Merge MCP tools with native and mock tools. MCP wins on name collision."""
    from api.agents.routing import route_to_main
    from api.core.mock_tools import MOCK_TOOLS
    from api.core.native_tools import NATIVE_TOOLS

    return {**MOCK_TOOLS, **NATIVE_TOOLS, "route_to_main": route_to_main, **mcp_tools}


# ── Public API ────────────────────────────────────────────────────────────────


async def init():
    """
    Startup: load mcp_servers.json, connect all servers, build unified tool map.
    Called once from FastAPI lifespan before the graph is compiled.
    """
    global _client, _tools_map

    server_configs = load_server_configs()
    client, mcp_tools = await _open_client(server_configs)

    _client = client
    _tools_map = _merge_tools(mcp_tools)

    _validate_skills()
    logger.info("MCP loader ready — %d tools total", len(_tools_map))


async def reload_mcp(new_config: dict | None = None) -> dict:
    """
    Hot-reload trigger: reconnect MCP servers and rebuild tool map.

    Pass new_config to add/change servers without touching the JSON file,
    or leave it None to re-read mcp_servers.json from disk.

    Returns a summary dict {tool_name: server_name} for the response payload.
    """
    global _client, _tools_map

    await _close_client()

    server_configs = new_config if new_config is not None else load_server_configs()
    client, mcp_tools = await _open_client(server_configs)

    _client = client
    _tools_map = _merge_tools(mcp_tools)

    _validate_skills()
    logger.info("MCP reloaded — %d tools total", len(_tools_map))
    return {"tools": sorted(_tools_map.keys()), "count": len(_tools_map)}


def reload_skills() -> dict:
    """
    Hot-reload trigger: re-scan skills directory and validate tool declarations.

    Does NOT touch the MCP client or tool map — purely filesystem re-scan.
    Returns a summary dict {skill_name: description} for the response payload.
    """
    from api.skills.registry import registry

    registry.scan_skills()
    _validate_skills()
    logger.info("Skills reloaded — %d skills", len(registry.catalog))
    return {name: sk.description for name, sk in registry.catalog.items()}


def get_tools_map() -> dict[str, BaseTool]:
    """Return the current unified tool map (MCP + mocks + route_to_main)."""
    return _tools_map


async def stop():
    """Shutdown: release client reference (sessions are per-call, nothing to close)."""
    await _close_client()
    logger.info("MCP loader stopped")


# ── Validation ────────────────────────────────────────────────────────────────


def _validate_skills():
    """
    Cross-check every skill's allowed-tools against the current tool map.
    Logs a WARNING for each missing tool so operators can act at startup
    instead of discovering gaps at runtime.
    """
    from api.skills.registry import registry

    missing = []
    for skill_name, skill_def in registry.catalog.items():
        for tool_name in skill_def.allowed_tools:
            if tool_name not in _tools_map:
                missing.append((skill_name, tool_name))
                logger.warning(
                    "Skill '%s' declares tool '%s' — NOT found in tool map",
                    skill_name,
                    tool_name,
                )
    if not missing:
        logger.info("Tool validation passed — all declared tools are available")
    return missing
