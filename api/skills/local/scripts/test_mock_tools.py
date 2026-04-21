import api.skills.local.scripts.mock_tools_olds as _mock_tools
from 
tool_fn = registry.local_tools.get(tool_name) or getattr(_mock_tools, tool_name, None)