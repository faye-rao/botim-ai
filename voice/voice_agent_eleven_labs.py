import logging
import os
import re
import uuid
import json


import httpx
from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    JobProcess,
    cli,
    inference,
    room_io,
    llm,
    TurnHandlingOptions
)
from livekit.agents.types import (
    APIConnectOptions,
    DEFAULT_API_CONNECT_OPTIONS,
    NOT_GIVEN,
    NotGivenOr,
)
from typing import Annotated, Any
from langchain_core.messages import SystemMessage
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph, add_messages
from livekit.plugins import noise_cancellation, silero, azure, openai, langchain, elevenlabs
from livekit.plugins.turn_detector.multilingual import MultilingualModel
from typing_extensions import TypedDict
from livekit.agents import tts as tts_module

logger = logging.getLogger("agent")

load_dotenv(".env")

# Map detected STT language prefixes to TTS language + voice
VOICE_ID = os.getenv("ELEVEN_VOICE_ID")
LANGUAGE_TTS_MAP: dict[str, dict[str, str]] = {
    "ar": {"language": "ar", "voice_id": VOICE_ID},
    "en": {"language": "en", "voice_id": VOICE_ID},
    "hi": {"language": "hi", "voice_id": VOICE_ID},
    "tr": {"language": "tr", "voice_id": VOICE_ID},
}





LANGGRAPH_API_URL = os.getenv("LANGGRAPH_API_URL", "http://10.0.0.5:5000/agent/chat/stream/")


class ElevenLabsHTTPTTS(elevenlabs.TTS):
    def __init__(self, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._capabilities = tts_module.TTSCapabilities(
            streaming=False,
            aligned_transcript=False,
        )

class LangGraphLLM(llm.LLM):
    """Custom LLM that calls a deployed LangGraph /chat/stream/ endpoint."""

    def __init__(self, api_url: str, room: rtc.Room, participant_attributes: dict[str, str] | None = None):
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
        """Convert LiveKit ChatContext into the message format your API expects."""
        messages = []
        for item in self._chat_ctx.items:
            if not hasattr(item, "role"):
                continue
            role = item.role
            # Flatten content list to a single string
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

        # Adjust the payload to match your deployed API's expected schema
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
                            # data = raw
                            data = {}

                        if current_event == "token":
                            token = data.get("token", "")

                        if current_event in ("domain", "graph", "node_start", "node_end", "done", "error", "interrupt"):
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

_AUDIO_TAG_RE = re.compile(r"\s*\[[^\]]*\]\s*")


class VoiceAgent(Agent):
    """Strips ElevenLabs audio tags (e.g. [warmly], [short pause]) from the
    transcript stream sent to the frontend. The TTS path still receives the
    raw text with tags, so the synthesized speech keeps the expressive cues."""

    async def transcription_node(self, text, model_settings):
        buffer = ""
        async for delta in text:
            buffer += str(delta)
            buffer = _AUDIO_TAG_RE.sub(" ", buffer)
            # Hold back from the last unmatched '[' in case a tag is mid-stream.
            open_idx = buffer.rfind("[")
            if open_idx == -1:
                if buffer:
                    yield buffer
                    buffer = ""
            elif open_idx > 0:
                yield buffer[:open_idx]
                buffer = buffer[open_idx:]
        # Drop trailing unclosed bracket content rather than leaking "[unclo".
        if buffer and not buffer.startswith("["):
            yield buffer


server = AgentServer()


def prewarm(proc: JobProcess):
    proc.userdata["vad"] = silero.VAD.load()


server.setup_fnc = prewarm


@server.rtc_session(agent_name="elevenlabs-voice-agent")
async def entrypoint(ctx: JobContext):
    ctx.log_context_fields = {"room": ctx.room.name}

    await ctx.connect()
    participant = await ctx.wait_for_participant()
    participant_attributes = participant.attributes

    logger.info(f"Participant attributes: {participant_attributes}")

    session = AgentSession(
        stt=elevenlabs.STT(
            model_id="scribe_v2",
            base_url=os.getenv("ELEVEN_BASE_URL"),
            api_key=os.getenv("ELEVEN_API_KEY"),
        ),
        llm=LangGraphLLM(api_url=LANGGRAPH_API_URL, room=ctx.room, participant_attributes=participant_attributes),
        tts=ElevenLabsHTTPTTS(
            voice_id=VOICE_ID,
            model=os.getenv("ELEVEN_MODEL_ID"),
            base_url=os.getenv("ELEVEN_BASE_URL"),
            api_key=os.getenv("ELEVEN_API_KEY"),
            language="en"
            ),
        vad=ctx.proc.userdata["vad"],
        preemptive_generation=False,
        turn_handling=TurnHandlingOptions(
            turn_detection=MultilingualModel(),
            # https://docs.livekit.io/reference/agents/turn-handling-options/#interruptionoptions
            interruption={"mode": "vad"},
        ),
        tts_text_transforms=["filter_emoji", "filter_markdown"]
    )

    current_tts_lang = None

    def on_user_input_transcribed(event):
        nonlocal current_tts_lang
        if not event.is_final or not event.language:
            return
        lang_prefix = str(event.language).split("-")[0].lower()
        if lang_prefix == current_tts_lang:
            return
        tts_config = LANGUAGE_TTS_MAP.get(lang_prefix)
        if tts_config and session.tts is not None:
            session.tts.update_options(
                language=tts_config["language"],
                voice_id=tts_config["voice_id"],
            )
            current_tts_lang = lang_prefix
            logger.info(
                f"TTS language switched to {tts_config['language']} "
                f"(voice: {tts_config['voice_id']})"
            )

    session.on("user_input_transcribed", on_user_input_transcribed)

    await session.start(agent=VoiceAgent(instructions=""), room=ctx.room)


if __name__ == "__main__":
    cli.run_app(server)
