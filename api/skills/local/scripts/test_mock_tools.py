"""Quick smoke test for mock tools."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[4]))

from api.core.mock_tools import MOCK_TOOLS

print(f"Mock tools registered: {sorted(MOCK_TOOLS.keys())}")
for name, tool in MOCK_TOOLS.items():
    print(f"  {name}: {tool.description[:60]}")
