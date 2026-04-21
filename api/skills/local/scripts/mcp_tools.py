# api/skills/mcp_manager.py

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from langchain_mcp_adapters.tools import load_mcp_tools as _load_mcp_tools
import asyncio

REMITTANCE_MCP_URL = "https://uat-api-intra.test2pay.com/remittance-cs-mcp/mcp"
REMITTANCE_MCP_TOKEN = "Bearer MIIEvgIBADANBgkqhkiG9w0BAQEFAASC"

CS_CONNECTOR_MCP_URL = "https://proxy-uat-ae.botim.me/csconnector/api/v1/mcp"
CS_CONNECTOR_APP_ID = "botim"

async def _load_tools_from_server(url: str, headers: dict) -> list:
    http_client = httpx.AsyncClient(
        headers=headers,
        timeout=httpx.Timeout(60.0, read=300.0),
        verify=False
    )
    async with http_client:
        async with streamable_http_client(url, http_client=http_client) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await _load_mcp_tools(session)


async def get_remittance_mcp_tools() -> list:
    headers = {"Authorization": REMITTANCE_MCP_TOKEN}
    return await _load_tools_from_server(REMITTANCE_MCP_URL, headers)


async def get_cs_connector_mcp_tools(token: str) -> list:
    headers = {
        "Authorization": f"Bearer {token}",
        "X-App-Id": CS_CONNECTOR_APP_ID,
    }
    return await _load_tools_from_server(CS_CONNECTOR_MCP_URL, headers)


async def get_mcp_tools(cs_connector_token: str = None) -> list:
    remittance_tools = await get_remittance_mcp_tools()
    cs_tools = []
    if cs_connector_token:
        cs_tools = await get_cs_connector_mcp_tools(cs_connector_token)
    return remittance_tools + cs_tools




async def main():
    tools = await get_remittance_mcp_tools()
    print(f"Tool sayısı: {len(tools)}")
    for t in tools:
        print(f"  - {t.name}")

asyncio.run(main())