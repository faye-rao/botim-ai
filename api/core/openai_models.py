"""OpenAI-compatible request/response models for the /v1/chat/completions endpoint."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict


# ── Request models ────────────────────────────────────────────────────────────


class ChatMessage(BaseModel):
    """A single message in the conversation history."""

    role: Literal["system", "user", "assistant", "tool"]
    content: str
    name: Optional[str] = None


class ChatCompletionRequest(BaseModel):
    """
    OpenAI-compatible chat completion request.

    Extra fields (ticket_id, session_id, is_admin, input_channel) are accepted
    via ``model_extra`` so callers can pass Botim-specific metadata without
    breaking standard OpenAI clients.
    """

    model: str = "botim-ai"
    messages: List[ChatMessage]
    stream: Optional[bool] = False
    user: Optional[str] = None

    # Accept extra fields for Botim-specific metadata (ticket_id, session_id, …)
    model_config = ConfigDict(extra="allow")


# ── Non-streaming response models ────────────────────────────────────────────


class ChatCompletionResponseChoiceMessage(BaseModel):
    role: Literal["assistant"] = "assistant"
    content: Optional[str] = None


class ChatCompletionResponseChoice(BaseModel):
    index: int = 0
    message: ChatCompletionResponseChoiceMessage
    finish_reason: Optional[str] = "stop"


class ChatCompletionResponse(BaseModel):
    id: str
    object: str = "chat.completion"
    created: int
    model: str
    choices: List[ChatCompletionResponseChoice]
    usage: Optional[Dict[str, int]] = None


# ── Streaming (chunked) response models ──────────────────────────────────────


class ChatCompletionChunkChoiceDelta(BaseModel):
    role: Optional[Literal["assistant"]] = None
    content: Optional[str] = None


class ChatCompletionChunkChoice(BaseModel):
    index: int = 0
    delta: ChatCompletionChunkChoiceDelta
    finish_reason: Optional[str] = None


class ChatCompletionChunk(BaseModel):
    id: str
    object: str = "chat.completion.chunk"
    created: int
    model: str
    choices: List[ChatCompletionChunkChoice]
