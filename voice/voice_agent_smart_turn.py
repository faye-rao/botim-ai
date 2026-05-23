import asyncio
from collections.abc import AsyncIterable
import json
import logging
import os
from typing import Any
import uuid

from dotenv import load_dotenv
import httpx
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    JobProcess,
    TurnHandlingOptions,
    UserStateChangedEvent,
    cli,
    llm,
)
from livekit.agents.types import (
    DEFAULT_API_CONNECT_OPTIONS,
    NOT_GIVEN,
    APIConnectOptions,
    NotGivenOr,
)
from livekit.agents.voice.room_io import AudioInputOptions, RoomOptions
from livekit.plugins import elevenlabs, silero
import numpy as np
import onnxruntime as ort
from transformers import WhisperFeatureExtractor

logger = logging.getLogger("agent")

load_dotenv(".env")

LANGGRAPH_API_URL = os.getenv("LANGGRAPH_API_URL", "http://10.0.0.5:5000/agent/chat/stream/")
SMART_TURN_MODEL_PATH = "/home/yasse/code/smart-turn/smart-turn-v3.2-cpu.onnx"

# Input sample rate for the pipeline. Must match smart-turn's expected rate (16 kHz)
# so no resampling is needed anywhere in the chain.
PIPELINE_SAMPLE_RATE = 16000


# ---------------------------------------------------------------------------
# LangGraph LLM (unchanged from voice_agent_eleven_labs.py)
# ---------------------------------------------------------------------------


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
        messages = []
        for item in self._chat_ctx.items:
            if not hasattr(item, "role"):
                continue
            text_parts = [part for part in item.content if isinstance(part, str)]
            if text_parts:
                messages.append({"role": item.role, "content": "".join(text_parts)})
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

        async with (
            httpx.AsyncClient() as client,
            client.stream(
                "POST",
                self._api_url,
                json=payload,
                timeout=60.0,
            ) as response,
        ):
            response.raise_for_status()
            current_event = None
            async for line in response.aiter_lines():
                if not line:
                    continue

                token = ""
                if line.startswith("event:"):
                    current_event = line[len("event:") :].strip()
                elif line.startswith("data:"):
                    raw = line[len("data:") :].strip()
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


# ---------------------------------------------------------------------------
# Audio buffer — accumulates frames for the current user utterance
# ---------------------------------------------------------------------------


class AudioBuffer:
    """
    Accumulates rtc.AudioFrame objects for the current user utterance.

    append() and reset() are called from the event loop (stt_node coroutine
    and user_state_changed handler). snapshot() produces a plain-list copy
    that is safe to hand off to a thread for ONNX inference.
    """

    def __init__(self) -> None:
        self._frames: list[rtc.AudioFrame] = []

    def append(self, frame: rtc.AudioFrame) -> None:
        self._frames.append(frame)

    def reset(self) -> None:
        self._frames = []

    def snapshot(self) -> list[rtc.AudioFrame]:
        """Return a shallow copy of the current frame list."""
        return list(self._frames)


# ---------------------------------------------------------------------------
# SmartTurn turn detector
# ---------------------------------------------------------------------------


def _build_ort_session(model_path: str) -> ort.InferenceSession:
    so = ort.SessionOptions()
    so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    so.inter_op_num_threads = 1
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(model_path, sess_options=so)


def _frames_to_numpy(frames: list[rtc.AudioFrame]) -> np.ndarray:
    """Concatenate int16 PCM frames and normalise to float32 in [-1, 1]."""
    arrays = [np.frombuffer(f.data, dtype=np.int16).astype(np.float32) for f in frames]
    audio = np.concatenate(arrays)
    max_val = np.max(np.abs(audio))
    if max_val > 0:
        audio /= max_val
    return audio


def _pad_or_truncate(audio: np.ndarray, n_seconds: int = 8, sample_rate: int = PIPELINE_SAMPLE_RATE) -> np.ndarray:
    """Keep the last n_seconds of audio, or zero-pad at the start if shorter."""
    max_samples = n_seconds * sample_rate
    if len(audio) > max_samples:
        return audio[-max_samples:]
    if len(audio) < max_samples:
        return np.pad(audio, (max_samples - len(audio), 0), mode="constant")
    return audio


class SmartTurnDetector:
    """
    _TurnDetector implementation backed by the smart-turn ONNX model.

    predict_end_of_turn() is awaited by the framework inside _bounce_eou_task
    immediately after VAD detects end-of-speech. Returning a high probability
    collapses the endpointing delay to min_delay; a low probability extends it
    to max_delay (which acts as the unconditional fallback).
    """

    def __init__(
        self,
        buffer: AudioBuffer,
        *,
        ort_session: ort.InferenceSession,
        feature_extractor: WhisperFeatureExtractor,
    ) -> None:
        self._buffer = buffer
        self._session = ort_session
        self._feature_extractor = feature_extractor

    @property
    def model(self) -> str:
        return "smart-turn-v3.2-cpu.onnx"

    @property
    def provider(self) -> str:
        return "pipecat-ai"

    async def unlikely_threshold(self, language) -> float | None:
        # smart-turn uses 0.5 as its own decision boundary
        return 0.5

    async def supports_language(self, language) -> bool:
        return True

    async def predict_end_of_turn(self, chat_ctx, *, timeout: float | None = None) -> float:
        frames = self._buffer.snapshot()  # copy in the event loop — safe
        if not frames:
            # No audio captured yet; return neutral probability so the
            # framework falls through to max_delay.
            return 0.5

        # Run blocking CPU work in a thread so the event loop stays free.
        t0 = asyncio.get_event_loop().time()
        probability = await asyncio.to_thread(self._infer, frames)
        elapsed_ms = (asyncio.get_event_loop().time() - t0) * 1000
        logger.info(
            "SmartTurn inference: probability=%.3f duration=%.1fms frames=%d", probability, elapsed_ms, len(frames)
        )
        return probability

    def _infer(self, frames: list[rtc.AudioFrame]) -> float:
        """Synchronous inference — runs in a worker thread."""
        audio = _frames_to_numpy(frames)
        audio = _pad_or_truncate(audio)

        inputs = self._feature_extractor(
            audio,
            sampling_rate=PIPELINE_SAMPLE_RATE,
            return_tensors="np",
            padding="max_length",
            max_length=8 * PIPELINE_SAMPLE_RATE,
            truncation=True,
            do_normalize=True,
        )

        input_features = inputs.input_features.squeeze(0).astype(np.float32)
        input_features = np.expand_dims(input_features, axis=0)

        outputs = self._session.run(None, {"input_features": input_features})
        return float(outputs[0][0][0])


# ---------------------------------------------------------------------------
# Agent subclass — taps audio frames into the shared buffer
# ---------------------------------------------------------------------------


class SmartTurnAgent(Agent):
    def __init__(self, buffer: AudioBuffer, **kwargs) -> None:
        super().__init__(**kwargs)
        self._buffer = buffer

    async def stt_node(
        self,
        audio: AsyncIterable[rtc.AudioFrame],
        model_settings,
    ):
        async def tapped():
            async for frame in audio:
                self._buffer.append(frame)
                yield frame

        async for event in super().stt_node(tapped(), model_settings):
            yield event


# ---------------------------------------------------------------------------
# Server setup
# ---------------------------------------------------------------------------

server = AgentServer()


def prewarm(proc: JobProcess) -> None:
    """
    Pre-initialise heavy resources once per worker process before any job
    starts. The ONNX session and Whisper feature extractor are expensive to
    load (~1-2 s); doing it here amortises that cost across all sessions.
    """
    proc.userdata["vad"] = silero.VAD.load()
    proc.userdata["ort_session"] = _build_ort_session(SMART_TURN_MODEL_PATH)
    proc.userdata["feature_extractor"] = WhisperFeatureExtractor(chunk_length=8)


server.setup_fnc = prewarm


@server.rtc_session()
async def entrypoint(ctx: JobContext) -> None:
    ctx.log_context_fields = {"room": ctx.room.name}

    await ctx.connect()
    participant = await ctx.wait_for_participant()
    participant_attributes = participant.attributes

    logger.info("Participant attributes: %s", participant_attributes)

    buffer = AudioBuffer()
    detector = SmartTurnDetector(
        buffer,
        ort_session=ctx.proc.userdata["ort_session"],
        feature_extractor=ctx.proc.userdata["feature_extractor"],
    )

    session = AgentSession(
        stt=elevenlabs.STT(
            model_id="scribe_v2",
            base_url=os.getenv("ELEVEN_BASE_URL"),
            api_key=os.getenv("ELEVEN_API_KEY"),
        ),
        llm=LangGraphLLM(
            api_url=LANGGRAPH_API_URL,
            room=ctx.room,
            participant_attributes=participant_attributes,
        ),
        tts=elevenlabs.TTS(
            voice_id="hpp4J3VqNfWAUOO0d1Us",
            model="eleven_flash_v2_5",
            base_url=os.getenv("ELEVEN_BASE_URL"),
            api_key=os.getenv("ELEVEN_API_KEY"),
            language="en",
        ),
        vad=ctx.proc.userdata["vad"],
        preemptive_generation=False,
        turn_handling=TurnHandlingOptions(
            turn_detection=detector,
            interruption={"mode": "vad"},
            endpointing={"min_delay": 0.5, "max_delay": 3.0},
        ),
        tts_text_transforms=["filter_emoji", "filter_markdown"],
    )

    def on_user_state_changed(ev: UserStateChangedEvent) -> None:
        # Reset the buffer as soon as the user starts speaking so we only
        # accumulate audio from the current utterance.
        if ev.new_state == "speaking":
            buffer.reset()

    session.on("user_state_changed", on_user_state_changed)

    await session.start(
        agent=SmartTurnAgent(buffer=buffer, instructions=""),
        room=ctx.room,
        room_options=RoomOptions(
            audio_input=AudioInputOptions(sample_rate=PIPELINE_SAMPLE_RATE),
        ),
    )


if __name__ == "__main__":
    cli.run_app(server)
