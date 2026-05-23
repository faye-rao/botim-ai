from __future__ import annotations

from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict


class SkillDefinition(BaseModel):
    """
    Standard format for an Agent Skill instruction package.
    """

    name: str
    description: str
    body: str
    skill_type: str = "standard"  # "standard" | "subgraph"
    location: Path | None = None
    allowed_tools: list[str] = []
    metadata: dict[str, Any] = {}
    subgraph: Any | None = (
        None  # compiled LangGraph subgraph (skill_type == "subgraph")
    )

    model_config = ConfigDict(arbitrary_types_allowed=True)
