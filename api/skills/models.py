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
    location: Optional[Path] = None
    allowed_tools: List[str] = []
    metadata: Dict[str, Any] = {}
    
    model_config = ConfigDict(arbitrary_types_allowed=True)
