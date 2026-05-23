"""Quick smoke test for mock tools."""

from __future__ import annotations
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from api.core.mock_tools import MOCK_TOOLS

print(f"Mock tools registered: {sorted(MOCK_TOOLS.keys())}")
for name, tool in MOCK_TOOLS.items():
    print(f"  {name}: {tool.description[:60]}")
