import asyncio, sys
sys.path.insert(0, r"C:\Users\ekinj\Desktop\botim-ai")
from api.skills.mcp_manager import build_remittance_tools

async def main():
    wrapped = build_remittance_tools()
    result = await wrapped[1].ainvoke({"user_id": "100000090883", "days_lookback": 30})
    # İlk transferin field'larına bak
    print(result["transfers"][0].keys())