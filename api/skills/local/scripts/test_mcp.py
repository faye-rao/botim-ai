import asyncio, sys
sys.path.insert(0, r"C:\Users\ekinj\Desktop\botim-ai")
from api.skills.mcp_manager import build_remittance_tools

async def main():
    wrapped = build_remittance_tools()
    tool_map = {t.name: t for t in wrapped}
    from api.skills.mcp_manager import _call_remittance_tool, _parse_mcp_response

    print("\n=== initiate_recall ===")
    result = await tool_map["initiate_recall"].ainvoke({
        "transfer_id": "131775830014550735",
        "reason": "WRONG_RECIPIENT"
    })
    print(result)

asyncio.run(main())