import os
import importlib
import yaml
from pathlib import Path
from typing import Dict, Optional, List, Callable
from .models import SkillDefinition


class SkillRegistry:
    def __init__(self, skills_dir: str):
        self.skills_dir = Path(skills_dir)
        self.catalog: Dict[str, SkillDefinition] = {}
        self.local_tools: Dict[str, Callable] = {}  # tool_name → callable (skill-local tools)

    def scan_skills(self):
        """Discovers and parses all SKILL.md files in the skills directory."""
        if not self.skills_dir.exists():
            print(f"Warning: Skills directory {self.skills_dir} does not exist.")
            return

        self.catalog.clear()
        self.local_tools.clear()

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
                if len(parts) < 3:
                    print(f"Error: Invalid SKILL.md format in {skill_md_path}")
                    continue

                fm = yaml.safe_load(parts[1]) or {}
                body_str = parts[2].strip()

                name = fm.get("name")
                desc = fm.get("description")
                if not name or not desc:
                    print(f"Error: Missing 'name' or 'description' in {skill_md_path}")
                    continue

                skill_type = fm.get("type", "standard")
                allowed_tools_str = fm.get("allowed-tools") or ""
                allowed_tools = [t.strip() for t in str(allowed_tools_str).split(",") if t.strip()]

                # For standard skills: auto-register local tools and validate
                # Subgraph skills use direct imports — their tools are not
                # resolved via resolve_tool() and should not be registered
                # (they may be @tool-decorated, which would double-wrap)
                if skill_type != "subgraph":
                    self._register_local_tools(skill_dir, name)
                    self._validate_tools(allowed_tools, name)

                skill_def = SkillDefinition(
                    name=name,
                    description=desc,
                    body=body_str,
                    skill_type=skill_type,
                    location=skill_dir,
                    allowed_tools=allowed_tools,
                    metadata=fm.get("metadata", {}),
                )

                # For subgraph-type skills, load and compile the subgraph
                if skill_type == "subgraph":
                    skill_def = self._load_subgraph(skill_def, fm)

                self.catalog[name] = skill_def
                print(f"Discovered skill: {name} (type={skill_type})")

            except Exception as e:
                print(f"Error scanning skill {skill_dir.name}: {e}")

    # ── Private helpers ────────────────────────────────────────────────────────

    def _register_local_tools(self, skill_dir: Path, skill_name: str):
        """Auto-register callable tools from a skill's scripts/mock_tools.py, if present."""
        tools_path = skill_dir / "scripts" / "mock_tools.py"
        if not tools_path.exists():
            return
        try:
            # Build dotted module path relative to the project root
            project_root = Path(os.path.dirname(__file__)).parent.parent
            rel = tools_path.relative_to(project_root).with_suffix("")
            module_path = ".".join(rel.parts)
            module = importlib.import_module(module_path)
            registered = []
            for attr_name in dir(module):
                if attr_name.startswith("_"):
                    continue
                fn = getattr(module, attr_name)
                if callable(fn) and not isinstance(fn, type):
                    self.local_tools[attr_name] = fn
                    registered.append(attr_name)
            if registered:
                print(f"  Registered local tools for '{skill_name}': {', '.join(registered)}")
        except Exception as e:
            print(f"  Warning: Could not load local tools for '{skill_name}': {e}")

    def _validate_tools(self, allowed_tools: List[str], skill_name: str):
        """Warn at startup if any declared tool cannot be resolved."""
        for tool_name in allowed_tools:
            if tool_name not in self.local_tools:
                print(f"  Warning: Skill '{skill_name}' declares unknown tool '{tool_name}'")

    def _load_subgraph(self, skill_def: SkillDefinition, fm: dict) -> SkillDefinition:
        """Dynamically load and compile the LangGraph subgraph declared in SKILL.md."""
        module_path = fm.get("module")
        factory_name = fm.get("factory")
        if not module_path or not factory_name:
            print(f"  Error: Subgraph skill '{skill_def.name}' missing 'module' or 'factory' in SKILL.md")
            return skill_def
        try:
            module = importlib.import_module(module_path)
            factory = getattr(module, factory_name)
            compiled = factory().compile()
            skill_def = skill_def.model_copy(update={"subgraph": compiled})
            print(f"  Loaded subgraph for skill '{skill_def.name}'")
        except Exception as e:
            print(f"  Error loading subgraph for skill '{skill_def.name}': {e}")
        return skill_def

    # ── Public API ─────────────────────────────────────────────────────────────

    def get_tier1_catalog(self) -> str:
        """Returns the XML-formatted Tier 1 catalog for the LLM router prompt."""
        xml_parts = ["<available_skills>"]
        for _, skill in self.catalog.items():
            xml_parts.append("  <skill>")
            xml_parts.append(f"    <name>{skill.name}</name>")
            xml_parts.append(f"    <description>{skill.description}</description>")
            xml_parts.append("  </skill>")
        xml_parts.append("</available_skills>")
        return "\n".join(xml_parts)

    def get_skill(self, name: str) -> Optional[SkillDefinition]:
        """Returns the full Tier 2 skill definition by name."""
        return self.catalog.get(name)

    def get_subgraph_skills(self) -> Dict[str, SkillDefinition]:
        """Returns skills that have a compiled subgraph."""
        return {
            name: sd
            for name, sd in self.catalog.items()
            if sd.skill_type == "subgraph" and sd.subgraph is not None
        }


# Skills reside in api/skills/local
DEFAULT_SKILLS_DIR = os.path.join(os.path.dirname(__file__), "local")
registry = SkillRegistry(DEFAULT_SKILLS_DIR)