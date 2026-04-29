import os
import sys
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent.parent / "api" / ".env")

EVAL_DIR = Path(__file__).parent
DATA_DIR = EVAL_DIR / "data"
RUNS_DIR = DATA_DIR / "runs"
SKILLS_DIR = EVAL_DIR.parent / "api" / "skills" / "local"

API_BASE_URL = os.getenv("API_BASE_URL", "http://localhost:8000")

LANGFUSE_BASE_URL = os.getenv("LANGFUSE_BASE_URL", os.getenv("LANGFUSE_HOST", "http://localhost:3000"))
LANGFUSE_PUBLIC_KEY = os.getenv("LANGFUSE_PUBLIC_KEY", "pk-lf-238d7a4b-9d8d-4759-8484-80570d439bf0")
LANGFUSE_SECRET_KEY = os.getenv("LANGFUSE_SECRET_KEY", "sk-lf-33105aad-0671-46b9-a694-1e71daf0614d")

# Core42 LLM — returns Anthropic-format responses for Claude models
CORE42_API_KEY = os.getenv("CORE42_API_KEY", "")
CORE42_BASE_URL = os.getenv("CORE42_BASE_URL", "https://api.core42.ai/v1")
EVAL_MODEL = os.getenv("EVAL_MODEL", "claude-sonnet-4.6")  # or mistral-small-3.2 / claude-opus-4.6

CHAT_STREAM_URL = f"{API_BASE_URL}/api/agent/chat/stream"


def llm_call(prompt: str, max_tokens: int = 1500) -> str:
    """
    Call the Core42 API and return the text response.

    Core42 accepts requests in OpenAI chat-completions format but returns
    Anthropic-format responses for Claude models:
      {"content": [{"type": "text", "text": "..."}], "stop_reason": "..."}
    This function handles both formats transparently.
    """
    import httpx  # imported here to keep config importable without httpx in all contexts

    if not CORE42_API_KEY:
        print("ERROR: CORE42_API_KEY is not set.", file=sys.stderr)
        sys.exit(1)

    url = f"{CORE42_BASE_URL}/chat/completions"
    headers = {
        "Authorization": f"Bearer {CORE42_API_KEY}",
        "Content-Type": "application/json",
    }
    body = {
        "model": EVAL_MODEL,
        "max_tokens": max_tokens,
        "messages": [{"role": "user", "content": prompt}],
    }

    resp = httpx.post(url, headers=headers, json=body, timeout=60)
    if not resp.is_success:
        print(f"ERROR {resp.status_code}: {resp.text}", file=sys.stderr)
    resp.raise_for_status()
    data = resp.json()

    # Anthropic format (Claude models via Core42)
    content_list = data.get("content")
    if isinstance(content_list, list) and content_list:
        text = content_list[0].get("text")
        if text is not None:
            return text

    # OpenAI format (fallback for Mistral or other models)
    choices = data.get("choices")
    if isinstance(choices, list) and choices:
        text = choices[0].get("message", {}).get("content")
        if text is not None:
            return text

    raise ValueError(
        f"Unexpected Core42 response — could not extract text.\n"
        f"Model={EVAL_MODEL}, status={resp.status_code}, body={data}"
    )
