import asyncio
import os
from dotenv import load_dotenv
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, ToolMessage

# Import from the central skills module
from api.skills.mcp_manager import get_mcp_tools

load_dotenv()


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