"""
Latency comparison: ElevenLabs `eleven_multilingual_v2` (WS + HTTP) vs
`eleven_v3` (HTTP only), with a real LLM in front so that measurements
reflect end-to-end time-to-first-audio (TTFA).

Pipelines
    A: LLM stream  -> WS TTS (eleven_multilingual_v2)   [token-level pipelining]
    B: LLM collect -> HTTP stream TTS (eleven_multilingual_v2)
    C: LLM collect -> HTTP stream TTS (eleven_v3)

A vs B isolates pipelining gain. B vs C isolates model-only TTS latency.

Env:
    voice/.env : ELEVEN_BASE_URL, ELEVEN_API_KEY, (voice id defaults to hardcoded)
    voice/.env or api/.env : BASE_MODEL_NAME, CORE42_BASE_URL, CORE42_API_KEY

Run:
    python -m voice.tests.tts_latency_test_v2
"""

import asyncio
import base64
import csv
from dataclasses import asdict, dataclass, field
import json
import os
from pathlib import Path
import statistics
import time
from urllib.parse import urlparse, urlunparse

from dotenv import load_dotenv
import httpx
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
import websockets

# ── Config ──────────────────────────────────────────────────────────────────
HERE = Path(__file__).resolve().parent
VOICE_DIR = HERE.parent
load_dotenv(VOICE_DIR / ".env")
load_dotenv(VOICE_DIR.parent / "api" / ".env", override=False)

VOICE_ID = os.getenv("ELEVEN_VOICE_ID", "hpp4J3VqNfWAUOO0d1Us")
OUTPUT_FORMAT = "mp3_44100_128"
TRIALS_PER_CELL = 5
INTER_TRIAL_SLEEP = 1.5

ELEVEN_BASE_URL = os.getenv("ELEVEN_BASE_URL", "").rstrip("/")
ELEVEN_API_KEY = os.getenv("ELEVEN_API_KEY", "")

BASE_MODEL_NAME = os.getenv("BASE_MODEL_NAME")
CORE42_BASE_URL = os.getenv("CORE42_BASE_URL")
CORE42_API_KEY = os.getenv("CORE42_API_KEY")

LENGTH_PROMPTS: dict[str, str] = {
    "short": "Reply in ONE short sentence (max 15 words). Question: What is the capital of France?",
    "medium": "Reply in exactly ONE paragraph of about 60 words. Question: Briefly describe how public transport works in a modern city.",
    "long": "Reply in about 300 words with multiple short paragraphs. Question: Explain how solar panels convert sunlight into electricity, covering materials, the physics, and practical considerations.",
}

SYS_PROMPT = "You are a helpful assistant. Follow the user's length instructions exactly."

# Let ElevenLabs handle buffering via generation_config.chunk_length_schedule.
# First threshold of 50 = minimum allowed by the API; lower values = earlier first audio.
WS_CHUNK_LENGTH_SCHEDULE = [50, 160, 250]


# ── Dataclasses ─────────────────────────────────────────────────────────────
@dataclass
class Trial:
    pipeline: str
    length: str
    trial: int
    llm_ttft_s: float = 0.0
    llm_total_s: float = 0.0
    tts_ttfa_s: float = 0.0  # first audio relative to TTS request start
    end_to_end_ttfa_s: float = 0.0  # first audio relative to prompt sent
    response_chars: int = 0
    error: str = ""
    extras: dict = field(default_factory=dict)


# ── Helpers ─────────────────────────────────────────────────────────────────
def _http_to_ws(base_url: str) -> str:
    parsed = urlparse(base_url)
    scheme = {"http": "ws", "https": "wss"}.get(parsed.scheme, "wss")
    return urlunparse((scheme, parsed.netloc, parsed.path, "", "", ""))


def _make_llm() -> ChatOpenAI:
    return ChatOpenAI(
        model=BASE_MODEL_NAME,
        temperature=0,
        base_url=CORE42_BASE_URL,
        api_key=CORE42_API_KEY,
        # no response_format, per user instruction
    )


async def _stream_llm(prompt: str):
    """Async generator of (chunk_text, t_first_token, t_done) timings.

    Yields: token strings. Stores first/last timestamps on the generator via attributes.
    """
    # Simple non-generator version: return (chunks, ttft, total)
    raise NotImplementedError


async def _collect_llm(prompt: str) -> tuple[str, float, float]:
    """Fully consume LLM stream. Returns (text, ttft_s, total_s) relative to call start."""
    llm = _make_llm()
    messages = [SystemMessage(content=SYS_PROMPT), HumanMessage(content=prompt)]
    t0 = time.perf_counter()
    ttft = 0.0
    chunks: list[str] = []
    async for chunk in llm.astream(messages):
        token = getattr(chunk, "content", "") or ""
        if token and ttft == 0.0:
            ttft = time.perf_counter() - t0
        if token:
            chunks.append(token)
    total = time.perf_counter() - t0
    return "".join(chunks), ttft, total


# ── Pipeline A: LLM stream -> WS multilingual_v2 ────────────────────────────
async def _run_pipeline_a(length: str, trial_idx: int) -> Trial:
    t = Trial(pipeline="A_ws_multilingual_v2", length=length, trial=trial_idx)
    prompt = LENGTH_PROMPTS[length]

    ws_base = _http_to_ws(ELEVEN_BASE_URL)
    ws_url = (
        f"{ws_base}/text-to-speech/{VOICE_ID}/stream-input"
        f"?model_id=eleven_multilingual_v2&output_format={OUTPUT_FORMAT}"
    )

    llm = _make_llm()
    messages = [SystemMessage(content=SYS_PROMPT), HumanMessage(content=prompt)]

    prompt_sent = time.perf_counter()
    first_audio_at: float | None = None
    response_text_parts: list[str] = []
    ttft = 0.0

    try:
        async with websockets.connect(ws_url, additional_headers={"xi-api-key": ELEVEN_API_KEY}) as ws:
            # BOS — hand buffering to ElevenLabs via chunk_length_schedule
            await ws.send(
                json.dumps(
                    {
                        "text": " ",
                        "voice_settings": {"stability": 0.5, "similarity_boost": 0.8},
                        "generation_config": {"chunk_length_schedule": WS_CHUNK_LENGTH_SCHEDULE},
                        "xi_api_key": ELEVEN_API_KEY,
                    }
                )
            )

            ws_request_start = time.perf_counter()

            async def sender():
                nonlocal ttft
                # Match _collect_llm: measure LLM TTFT from just before astream,
                # so it excludes WS handshake + BOS send.
                llm_start = time.perf_counter()
                async for chunk in llm.astream(messages):
                    token = getattr(chunk, "content", "") or ""
                    if not token:
                        continue
                    if ttft == 0.0:
                        ttft = time.perf_counter() - llm_start
                    response_text_parts.append(token)
                    await ws.send(json.dumps({"text": token}))
                # EOS — also drains any residual buffer below the smallest threshold
                await ws.send(json.dumps({"text": ""}))

            async def receiver():
                nonlocal first_audio_at
                while True:
                    try:
                        raw = await ws.recv()
                    except websockets.ConnectionClosed:
                        return
                    try:
                        msg = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    audio_b64 = msg.get("audio")
                    if audio_b64 and first_audio_at is None and len(base64.b64decode(audio_b64)) > 0:
                        first_audio_at = time.perf_counter()
                        return
                    if msg.get("isFinal"):
                        return

            await asyncio.gather(sender(), receiver())

        t.llm_ttft_s = ttft
        if first_audio_at is not None:
            t.end_to_end_ttfa_s = first_audio_at - prompt_sent
            t.tts_ttfa_s = first_audio_at - ws_request_start
        else:
            t.error = "no audio received"
        t.response_chars = sum(len(p) for p in response_text_parts)
        t.llm_total_s = time.perf_counter() - prompt_sent  # approximate (LLM done ≤ WS done)
    except Exception as e:
        t.error = f"{type(e).__name__}: {e}"

    return t


# ── Pipelines B and C: LLM collect -> HTTP stream ───────────────────────────
async def _run_pipeline_http(length: str, trial_idx: int, model_id: str, tag: str) -> Trial:
    t = Trial(pipeline=tag, length=length, trial=trial_idx)
    prompt = LENGTH_PROMPTS[length]

    prompt_sent = time.perf_counter()
    try:
        text, ttft, llm_total = await _collect_llm(prompt)
        t.llm_ttft_s = ttft
        t.llm_total_s = llm_total
        t.response_chars = len(text)

        url = f"{ELEVEN_BASE_URL}/text-to-speech/{VOICE_ID}/stream?output_format={OUTPUT_FORMAT}"
        headers = {"xi-api-key": ELEVEN_API_KEY, "Content-Type": "application/json"}
        payload = {
            "text": text,
            "model_id": model_id,
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.8},
        }

        tts_start = time.perf_counter()
        first_audio_at: float | None = None
        async with (
            httpx.AsyncClient(timeout=60.0) as client,
            client.stream("POST", url, headers=headers, json=payload) as resp,
        ):
            if resp.status_code != 200:
                body = await resp.aread()
                t.error = f"HTTP {resp.status_code}: {body[:200].decode('utf-8', 'replace')}"
                return t
            async for chunk in resp.aiter_bytes():
                if chunk:
                    first_audio_at = time.perf_counter()
                    break

        if first_audio_at is None:
            t.error = "no audio received"
        else:
            t.tts_ttfa_s = first_audio_at - tts_start
            t.end_to_end_ttfa_s = first_audio_at - prompt_sent
    except Exception as e:
        t.error = f"{type(e).__name__}: {e}"

    return t


async def _run_pipeline_b(length: str, trial_idx: int) -> Trial:
    return await _run_pipeline_http(length, trial_idx, "eleven_multilingual_v2", "B_http_multilingual_v2")


async def _run_pipeline_c(length: str, trial_idx: int) -> Trial:
    return await _run_pipeline_http(length, trial_idx, "eleven_v3", "C_http_eleven_v3")


# ── Driver ──────────────────────────────────────────────────────────────────
PIPELINES = [
    ("A_ws_multilingual_v2", _run_pipeline_a),
    ("B_http_multilingual_v2", _run_pipeline_b),
    ("C_http_eleven_v3", _run_pipeline_c),
]


def _pct(values: list[float], p: float) -> float:
    if not values:
        return float("nan")
    s = sorted(values)
    k = max(0, min(len(s) - 1, round((p / 100.0) * (len(s) - 1))))
    return s[k]


def _summarize(trials: list[Trial]) -> str:
    lines = ["", "## End-to-end TTFA (seconds) — prompt sent → first audio byte", ""]
    header = "| pipeline | length | n | median | p95 | min | max | median LLM ttft | median LLM total |"
    sep = "|---|---|---|---|---|---|---|---|---|"
    lines += [header, sep]
    for pname, _ in PIPELINES:
        for length in LENGTH_PROMPTS:
            cell = [t for t in trials if t.pipeline == pname and t.length == length and not t.error]
            e2e = [t.end_to_end_ttfa_s for t in cell]
            ttft = [t.llm_ttft_s for t in cell]
            total = [t.llm_total_s for t in cell]
            if not cell:
                lines.append(f"| {pname} | {length} | 0 | — | — | — | — | — | — |")
                continue
            lines.append(
                f"| {pname} | {length} | {len(cell)} "
                f"| {statistics.median(e2e):.3f} | {_pct(e2e, 95):.3f} "
                f"| {min(e2e):.3f} | {max(e2e):.3f} "
                f"| {statistics.median(ttft):.3f} | {statistics.median(total):.3f} |"
            )
    errors = [t for t in trials if t.error]
    if errors:
        lines += ["", "### Errors", ""]
        for t in errors:
            lines.append(f"- {t.pipeline} / {t.length} / trial {t.trial}: {t.error}")
    return "\n".join(lines)


async def main() -> None:
    missing = [
        k
        for k, v in {
            "ELEVEN_BASE_URL": ELEVEN_BASE_URL,
            "ELEVEN_API_KEY": ELEVEN_API_KEY,
            "BASE_MODEL_NAME": BASE_MODEL_NAME,
            "CORE42_BASE_URL": CORE42_BASE_URL,
            "CORE42_API_KEY": CORE42_API_KEY,
        }.items()
        if not v
    ]
    if missing:
        raise SystemExit(f"Missing env vars: {', '.join(missing)}")

    trials: list[Trial] = []
    total_runs = len(PIPELINES) * len(LENGTH_PROMPTS) * TRIALS_PER_CELL
    run_idx = 0

    for length, prompt in LENGTH_PROMPTS.items():
        # Warm up right before this length's trials so prefix caching is hot
        # for the measured runs.
        print(f"Warming up LLM for {length} ...", flush=True)
        warm_text, warm_ttft, warm_total = await _collect_llm(prompt)
        print(f"  warmup {length}: ttft={warm_ttft:.3f}s total={warm_total:.3f}s chars={len(warm_text)}")
        await asyncio.sleep(INTER_TRIAL_SLEEP)

        for pname, runner in PIPELINES:
            for i in range(TRIALS_PER_CELL):
                run_idx += 1
                print(f"[{run_idx}/{total_runs}] {pname} / {length} / trial {i + 1} ... ", end="", flush=True)
                t = await runner(length, i + 1)
                trials.append(t)
                if t.error:
                    print(f"ERROR ({t.error})")
                else:
                    print(
                        f"e2e={t.end_to_end_ttfa_s:.3f}s "
                        f"tts={t.tts_ttfa_s:.3f}s "
                        f"llm_ttft={t.llm_ttft_s:.3f}s "
                        f"chars={t.response_chars}"
                    )
                await asyncio.sleep(INTER_TRIAL_SLEEP)

    # Write raw CSV
    csv_path = HERE / "tts_latency_results.csv"
    with csv_path.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(asdict(trials[0]).keys()))
        writer.writeheader()
        for t in trials:
            row = asdict(t)
            row["extras"] = json.dumps(row["extras"])
            writer.writerow(row)

    summary = _summarize(trials)
    print(summary)
    (HERE / "tts_latency_results.md").write_text(summary)
    print(f"\nRaw results: {csv_path}")
    print(f"Summary:     {HERE / 'tts_latency_results.md'}")


if __name__ == "__main__":
    asyncio.run(main())
