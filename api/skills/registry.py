import os
import yaml
from pathlib import Path
from typing import Dict, Optional, List
from .models import SkillDefinition

class SkillRegistry:
    def __init__(self, skills_dir: str):
        self.skills_dir = Path(skills_dir)
        self.catalog: Dict[str, SkillDefinition] = {}

    def scan_skills(self):
        """Discovers and parses all SKILL.md files in the skills directory."""
        if not self.skills_dir.exists():
            print(f"Warning: Skills directory {self.skills_dir} does not exist.")
            return

        self.catalog.clear()
        
        for skill_dir in self.skills_dir.iterdir():
            if not skill_dir.is_dir():
                continue
                
            skill_md_path = skill_dir / "SKILL.md"
            if not skill_md_path.exists():
                print(f"Warning: Missing SKILL.md in {skill_dir}")
                continue

            try:
                content = skill_md_path.read_text(encoding="utf-8")
                
                parts = content.split('---', 2)
                if len(parts) >= 3:
                    frontmatter_str = parts[1]
                    body_str = parts[2].strip()
                    
                    metadata = yaml.safe_load(frontmatter_str) or {}
                    
                    name = metadata.get("name")
                    desc = metadata.get("description")
                    if not name or not desc:
                        print(f"Error: Missing 'name' or 'description' in {skill_md_path}")
                        continue
                        
                    allowed_tools_str = metadata.get("allowed-tools") or ""
                    allowed_tools = [t.strip() for t in allowed_tools_str.split(" ") if t.strip()]
                    
                    skill_def = SkillDefinition(
                        name=name,
                        description=desc,
                        body=body_str,
                        location=skill_dir,
                        allowed_tools=allowed_tools,
                        metadata=metadata.get("metadata", {})
                    )
                    
                    self.catalog[name] = skill_def
                    print(f"Discovered skill: {name}")
                else:
                    print(f"Error: Invalid SKILL.md format in {skill_md_path}")
            except Exception as e:
                print(f"Error scanning skill {skill_dir.name}: {e}")

    def get_tier1_catalog(self) -> str:
        """Returns the XML-formatted tier 1 catalog for the LLM router prompt."""
        xml_parts = ["<available_skills>"]
        for _, skill in self.catalog.items():
            xml_parts.append("  <skill>")
            xml_parts.append(f"    <name>{skill.name}</name>")
            xml_parts.append(f"    <description>{skill.description}</description>")
            xml_parts.append("  </skill>")
        xml_parts.append("</available_skills>")
        return "\n".join(xml_parts)

    def get_skill(self, name: str) -> Optional[SkillDefinition]:
        """Returns the full Tier 2 skill definition."""
        return self.catalog.get(name)

# Skills reside in api/skills/local
DEFAULT_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "local")
registry = SkillRegistry(DEFAULT_SKILLS_DIR)
