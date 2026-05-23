"""
Standalone LLM service latency probe.

Hits an OpenAI-compatible /chat/completions endpoint directly with httpx —
no project imports, no test framework, no langchain. Just measures the
service.

Run:

    python api/tests/llm_service_probe.py
    python api/tests/llm_service_probe.py --model gpt-4o-mini --trials 10
    python api/tests/llm_service_probe.py --max-tokens 32 --prompt "hello"
    python api/tests/llm_service_probe.py --no-stream

Env (any of these spellings work):
    BASE_URL      | CORE42_BASE_URL | OPENAI_BASE_URL
    API_KEY       | CORE42_API_KEY  | OPENAI_API_KEY
    MODEL         | BASE_MODEL_NAME

If api/.env is present, it is loaded automatically (via python-dotenv if
installed, otherwise a tiny inline parser).
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import time

import httpx

# ── env loading (no hard dep on python-dotenv) ───────────────────────────────


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    try:
        from dotenv import load_dotenv  # type: ignore

        load_dotenv(path)
        return
    except ImportError:
        pass
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip("'").strip('"'))


_load_dotenv(Path(__file__).resolve().parent.parent / ".env")


# ── core probe ───────────────────────────────────────────────────────────────


def _percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    return s[round(p * (len(s) - 1))]


def _stream(
    client: httpx.Client, url: str, headers: dict, payload: dict
) -> tuple[float | None, float, dict | None]:
    start = time.perf_counter()
    ttft: float | None = None
    usage: dict | None = None
    with client.stream("POST", url, json=payload, headers=headers) as r:
        r.raise_for_status()
        for line in r.iter_lines():
            if not line or not line.startswith("data: "):
                continue
            data = line[6:]
            if data == "[DONE]":
                break
            try:
                chunk = json.loads(data)
            except json.JSONDecodeError:
                continue
            choices = chunk.get("choices") or []
            if ttft is None and choices:
                delta = choices[0].get("delta") or {}
                if delta.get("content"):
                    ttft = (time.perf_counter() - start) * 1000
            if chunk.get("usage"):
                usage = chunk["usage"]
    return ttft, (time.perf_counter() - start) * 1000, usage


def _invoke(
    client: httpx.Client, url: str, headers: dict, payload: dict
) -> tuple[None, float, dict | None]:
    start = time.perf_counter()
    r = client.post(url, json=payload, headers=headers)
    r.raise_for_status()
    return None, (time.perf_counter() - start) * 1000, r.json().get("usage")


# ── CLI ──────────────────────────────────────────────────────────────────────


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    p.add_argument(
        "--base-url",
        default=os.getenv("BASE_URL")
        or os.getenv("CORE42_BASE_URL")
        or os.getenv("OPENAI_BASE_URL"),
    )
    p.add_argument(
        "--api-key",
        default=os.getenv("API_KEY")
        or os.getenv("CORE42_API_KEY")
        or os.getenv("OPENAI_API_KEY"),
    )
    p.add_argument(
        "--model", default=os.getenv("MODEL") or os.getenv("BASE_MODEL_NAME")
    )
    p.add_argument(
        "--prompt",
        default="Hi, I sent money to India a couple of days ago and I am wondering where it is.",
    )
    p.add_argument(
        "--system", default="You are a helpful assistant. Reply in one short sentence."
    )
    p.add_argument("--trials", type=int, default=5)
    p.add_argument("--max-tokens", type=int, default=None)
    p.add_argument("--temperature", type=float, default=0.0)
    p.add_argument(
        "--no-stream", action="store_true", help="Use plain POST instead of streaming."
    )
    p.add_argument(
        "--no-warmup", action="store_true", help="Skip the discarded warm-up call."
    )
    p.add_argument("--timeout", type=float, default=60.0)
    return p.parse_args()


def main() -> int:
    args = _parse_args()
    if not args.base_url or not args.api_key or not args.model:
        print("ERROR: need base-url, api-key, model (via flags or env).")
        return 2

    url = args.base_url.rstrip("/") + "/chat/completions"
    headers = {
        "Authorization": f"Bearer {args.api_key}",
        "Content-Type": "application/json",
    }
    payload: dict = {
        "model": args.model,
        "messages": [
            {"role": "system", "content": args.system},
            {"role": "user", "content": args.prompt},
        ],
        "temperature": args.temperature,
    }
    if args.max_tokens is not None:
        payload["max_tokens"] = args.max_tokens
    if not args.no_stream:
        payload["stream"] = True
        payload["stream_options"] = {"include_usage": True}

    stream = not args.no_stream
    print(f"target  : {url}")
    print(f"model   : {args.model}")
    print(f"stream  : {stream}")
    print(f"trials  : {args.trials}")
    print()

    totals: list[float] = []
    ttfts: list[float] = []
    last_usage: dict | None = None

    with httpx.Client(timeout=httpx.Timeout(args.timeout)) as client:
        if not args.no_warmup:
            try:
                (_stream if stream else _invoke)(client, url, headers, payload)
                print("warmup  : ok (discarded)")
            except Exception as e:
                print(f"warmup  : ERROR {type(e).__name__}: {e}")

        for i in range(1, args.trials + 1):
            try:
                ttft, total, usage = (_stream if stream else _invoke)(
                    client, url, headers, payload
                )
                totals.append(total)
                if ttft is not None:
                    ttfts.append(ttft)
                if usage:
                    last_usage = usage
                ttft_str = f"{round(ttft):>5} ms" if ttft is not None else "    —"
                print(
                    f"trial {i:>2}: ttft={ttft_str}  total={round(total):>6} ms  usage={usage or {}}"
                )
            except Exception as e:
                print(f"trial {i:>2}: ERROR {type(e).__name__}: {e}")

    if not totals:
        print("\nNo successful trials.")
        return 1

    print()
    print("Summary:")
    print(f"  total p50 = {round(_percentile(totals, 0.50))} ms")
    print(f"  total p95 = {round(_percentile(totals, 0.95))} ms")
    print(f"  total max = {round(max(totals))} ms")
    if ttfts:
        print(f"  ttft  p50 = {round(_percentile(ttfts, 0.50))} ms")
        print(f"  ttft  p95 = {round(_percentile(ttfts, 0.95))} ms")
    if last_usage:
        print(f"  last usage: {last_usage}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
