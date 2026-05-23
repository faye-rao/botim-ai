import logging
import os

from dotenv import load_dotenv
from langgraph_llm import LangGraphLLM
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, JobProcess, TurnHandlingOptions, cli
from livekit.plugins import elevenlabs, silero
from livekit.plugins.turn_detector.multilingual import MultilingualModel

logger = logging.getLogger("agent")

load_dotenv(".env")

# Map detected STT language prefixes to TTS language + voice
LANGUAGE_TTS_MAP: dict[str, dict[str, str]] = {
    "ar": {"language": "ar", "voice_id": "hpp4J3VqNfWAUOO0d1Us"},
    "en": {"language": "en", "voice_id": "hpp4J3VqNfWAUOO0d1Us"},
    "hi": {"language": "hi", "voice_id": "hpp4J3VqNfWAUOO0d1Us"},
    "tr": {"language": "tr", "voice_id": "hpp4J3VqNfWAUOO0d1Us"},
}


LANGGRAPH_API_URL = os.getenv("LANGGRAPH_API_URL", "http://10.0.0.5:5000/agent/chat/stream/")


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
        tts=elevenlabs.TTS(
            voice_id="hpp4J3VqNfWAUOO0d1Us",
            model="eleven_multilingual_v2",
            base_url=os.getenv("ELEVEN_BASE_URL"),
            api_key=os.getenv("ELEVEN_API_KEY"),
            language="en",
        ),
        vad=ctx.proc.userdata["vad"],
        preemptive_generation=False,
        turn_handling=TurnHandlingOptions(
            turn_detection=MultilingualModel(),
            # https://docs.livekit.io/reference/agents/turn-handling-options/#interruptionoptions
            interruption={"mode": "vad"},
        ),
        tts_text_transforms=["filter_emoji", "filter_markdown"],
    )

    # current_tts_lang = None

    # def on_user_input_transcribed(event):
    #     nonlocal current_tts_lang
    #     if not event.is_final or not event.language:
    #         return
    #     lang_prefix = str(event.language).split("-")[0].lower()
    #     if lang_prefix == current_tts_lang:
    #         return
    #     tts_config = LANGUAGE_TTS_MAP.get(lang_prefix)
    #     if tts_config and session.tts is not None:
    #         session.tts.update_options(
    #             language=tts_config["language"],
    #             voice_id=tts_config["voice_id"],
    #         )
    #         current_tts_lang = lang_prefix
    #         logger.info(
    #             f"TTS language switched to {tts_config['language']} "
    #             f"(voice: {tts_config['voice_id']})"
    #         )

    # session.on("user_input_transcribed", on_user_input_transcribed)

    await session.start(agent=Agent(instructions=""), room=ctx.room)


if __name__ == "__main__":
    cli.run_app(server)
