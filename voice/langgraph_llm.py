import json
import logging
import uuid
from typing import Any

import httpx
from livekit import rtc
from livekit.agents import llm
from livekit.agents.types import (
    DEFAULT_API_CONNECT_OPTIONS,
    NOT_GIVEN,
    APIConnectOptions,
    NotGivenOr,
)

logger = logging.getLogger("agent")


class LangGraphLLM(llm.LLM):
    """Custom LLM that calls a deployed LangGraph /chat/stream/ endpoint."""

    def __init__(
        self,
        api_url: str,
        room: rtc.Room,
        participant_attributes: dict[str, str] | None = None,
    ):
        super().__init__()
        self._api_url = api_url.rstrip("/")
        self._room = room
        self._participant_attributes = participant_attributes or {}

    @property
    def model(self) -> str:
        return "langgraph-remote"

    @property
    def provider(self) -> str:
        return "langgraph"

    def chat(
        self,
        *,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool] | None = None,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
        parallel_tool_calls: NotGivenOr[bool] = NOT_GIVEN,
        tool_choice: NotGivenOr[llm.ToolChoice] = NOT_GIVEN,
        extra_kwargs: NotGivenOr[dict[str, Any]] = NOT_GIVEN,
    ) -> "LangGraphLLMStream":
        return LangGraphLLMStream(
            self,
            api_url=self._api_url,
            chat_ctx=chat_ctx,
            tools=tools or [],
            conn_options=conn_options,
            room=self._room,
            participant_attributes=self._participant_attributes,
        )


class LangGraphLLMStream(llm.LLMStream):
    def __init__(
        self,
        owner: LangGraphLLM,
        *,
        api_url: str,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        conn_options: APIConnectOptions,
        room: rtc.Room,
        participant_attributes: dict[str, str],
    ):
        super().__init__(owner, chat_ctx=chat_ctx, tools=tools, conn_options=conn_options)
        self._api_url = api_url
        self._room = room
        self._participant_attributes = participant_attributes

    def _build_messages(self) -> list[dict]:
        """Convert LiveKit ChatContext into the message format the API expects."""
        messages = []
        for item in self._chat_ctx.items:
            if not hasattr(item, "role"):
                continue
            role = item.role
            text_parts = []
            for part in item.content:
                if isinstance(part, str):
                    text_parts.append(part)
            if text_parts:
                messages.append({"role": role, "content": "".join(text_parts)})
        return messages

    async def _run(self) -> None:
        request_id = str(uuid.uuid4())
        messages = self._build_messages()
        last_message_content = messages[-1]["content"]

        attrs = self._participant_attributes
        payload = {
            "user_input": last_message_content,
            "user_id": attrs.get("userId", "u1"),
            "ticket_id": attrs.get("ticketId", f"ticket-{uuid.uuid4().hex[:8]}"),
            "is_admin": attrs.get("isAdmin", "false").lower() == "true",
            "session_id": attrs.get("sessionId", f"session-{uuid.uuid4().hex[:8]}"),
            "input_channel": "voice",
        }

        async with httpx.AsyncClient() as client:
            async with client.stream(
                "POST",
                self._api_url,
                json=payload,
                timeout=60.0,
            ) as response:
                response.raise_for_status()
                current_event = None
                async for line in response.aiter_lines():
                    if not line:
                        continue

                    token = ""
                    if line.startswith("event:"):
                        current_event = line[len("event:"):].strip()

                    elif line.startswith("data:"):
                        raw = line[len("data:"):].strip()
                        try:
                            data = json.loads(raw)
                        except json.JSONDecodeError:
                            data = {}

                        if current_event == "token":
                            token = data.get("token", "")

                        if current_event in (
                            "domain",
                            "graph",
                            "node_start",
                            "node_end",
                            "done",
                            "error",
                            "interrupt",
                        ):
                            event_payload = json.dumps({"event": current_event, **data})
                            logger.debug(f"Publishing agent event: {event_payload}")
                            await self._room.local_participant.publish_data(
                                event_payload.encode(),
                                reliable=True,
                                topic="agent_events",
                            )

                    if token:
                        self._event_ch.send_nowait(
                            llm.ChatChunk(
                                id=request_id,
                                delta=llm.ChoiceDelta(role="assistant", content=token),
                            )
                        )
