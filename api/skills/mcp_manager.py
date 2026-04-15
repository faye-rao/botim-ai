import logging
from langchain_mcp_adapters.client import MultiServerMCPClient
from .token_manager import token_manager

logger = logging.getLogger(__name__)

async def get_mcp_tools():
    """Helper to initialize client with the latest fresh token and return tools."""
    token = await token_manager.start()
    client = MultiServerMCPClient({
        "cs-connector": {
            "url": "https://proxy-uat-ae.botim.me/csconnector/api/v1/mcp",
            "transport": "streamable_http",
            "headers": {
                "Authorization": f"Bearer {token}",
                "X-App-Id": "botim",
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
        }
    })
    return await client.get_tools()
