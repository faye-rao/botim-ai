import asyncio, sys
sys.path.insert(0, r"C:\Users\ekinj\Desktop\botim-ai")
from api.skills.mcp_manager import build_remittance_tools
from api.skills.mcp_manager import _call_remittance_tool, _parse_mcp_response

async def main():
    wrapped = build_remittance_tools()
    tool_map = {t.name: t for t in wrapped}
    from api.skills.mcp_manager import _call_remittance_tool, _parse_mcp_response

    test_cases = [
        (131775565963549216, "100000087754", "Test User"),
        (131775807747348248, "100000090883", "Test User2"),
        (131775745329668604, "100000090883", "Test User3"),
        (131775855693051698, "100000079354", "Test User4"),
        (131775833514575656, "100000085002", "Test User5"),
        (999000000000000106, "999999000001", "Test User6"),
        (999000000000000111, "999999000001", "Test User7"),
        (999000000000000101, "999999000001", "Test User8"),
        (999000000000000103, "999999000001", "Test User9"),
    ]

    for order_no, payer_id, new_name in test_cases:
        raw = _parse_mcp_response(await _call_remittance_tool("request_name_change", {
            "orderNo": order_no,
            "newBeneficiaryName": new_name,
            "payerId": payer_id
        }))
        
        print("-----"*20)
        print(raw)

asyncio.run(main())