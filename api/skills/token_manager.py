<<<<<<< HEAD
from __future__ import annotations

import asyncio
import logging
import os
=======
"""
api/skills/token_manager.py
>>>>>>> 4680474 (added rag tool and changed token management process)

Backward-compatible re-export.
Token management has been moved to api/core/token_manager.py.

This module re-exports `token_manager` (CS Connector instance) so that
existing imports in mcp_loader.py and elsewhere continue to work unchanged.
"""

from api.core.token_manager import cs_token_manager as token_manager

__all__ = ["token_manager"]
