"""
api/skills/token_manager.py

Backward-compatible re-export.
Token management has been moved to api/core/token_manager.py.

This module re-exports `token_manager` (CS Connector instance) so that
existing imports in mcp_loader.py and elsewhere continue to work unchanged.
"""

from api.core.token_manager import cs_token_manager as token_manager

__all__ = ["token_manager"]
