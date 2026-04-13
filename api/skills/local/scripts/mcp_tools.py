import asyncio
import httpx
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, ToolMessage
import os
from dotenv import load_dotenv
load_dotenv()

async def get_access_token() -> str:
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "https://betaproxy-hk.botim.me:7443/openapiProxy/api/authserver/oauth2/token",
            data={
                "grant_type": "client_credentials",
                "client_id": "bot2eeeMlJwfkYs2l",
                "client_secret": "Ddvyds5SCLFGUoTf",
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        return resp.json()["data"]["access_token"]


async def get_mcp_tools():
    token = await get_access_token()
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


async def main():
    tools = await get_mcp_tools()
    tools_by_name = {tool.name: tool for tool in tools}
    
    llm = ChatOpenAI(
        model=os.getenv("BASE_MODEL_NAME"),
        temperature=0,
        base_url=os.getenv("CORE42_BASE_URL"),
        api_key=os.getenv("CORE42_API_KEY"),
    )
    
    llm_with_tools = llm.bind_tools(tools)
    
    messages = [HumanMessage("Create a botim ticket for user ID u1, ")]
    
    while True:
        response = await llm_with_tools.ainvoke(messages)
        messages.append(response)
        print("LLM response:", response)
        
        if not response.tool_calls:
            print("Final:", response.content)
            break
        
        for tool_call in response.tool_calls:
            print(f"Calling tool: {tool_call['name']} with {tool_call['args']}")
            tool = tools_by_name[tool_call["name"]]
            result = await tool.ainvoke(tool_call["args"])
            print(f"Tool result: {result}")
            messages.append(ToolMessage(content=str(result), tool_call_id=tool_call["id"]))


asyncio.run(main())