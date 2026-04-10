from pathlib import Path
from typing import List, Dict, Optional, Any
from pydantic import BaseModel, ConfigDict


class SkillDefinition(BaseModel):
    """
    Standard format for an Agent Skill instruction package.
    """
    name: str
    description: str
    body: str
    skill_type: str = "standard"       # "standard" | "subgraph"
    location: Optional[Path] = None
    allowed_tools: List[str] = []
    metadata: Dict[str, Any] = {}
    subgraph: Optional[Any] = None     # compiled LangGraph subgraph (skill_type == "subgraph")

    model_config = ConfigDict(arbitrary_types_allowed=True)