import asyncio, sys
sys.path.insert(0, r"C:\Users\ekinj\Desktop\botim-ai")
from api.skills.mcp_manager import build_remittance_tools

async def main():
    wrapped = build_remittance_tools()
    tool_map = {t.name: t for t in wrapped}


    print("\n=== status_tracking ===")
    result = await tool_map["status_tracking"].ainvoke({"transfer_id": "131775826756522173"})
    print(result)

    print("\n=== get_transfer_status ===")
    result = await tool_map["get_transfer_status"].ainvoke({"transfer_id": "131775826756522173"})
    print(result)
    
    print("\n=== user_id_check ===")
    result = await tool_map["user_id_check"].ainvoke({"user_id": "100000079354"})
    print(result)

    from api.skills.mcp_manager import _call_remittance_tool, _parse_mcp_response
    print("\n=== request_name_change raw ===")
    raw = _parse_mcp_response(await _call_remittance_tool("request_name_change", {
        "orderNo": 999000000000000101,
        "newBeneficiaryName": "Test User",
        "payerId": "999999000001"
    }))
    print(raw)




asyncio.run(main())