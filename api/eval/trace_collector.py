"""
Fetch Langfuse traces for post-run analysis (used by SOP compliance metric).
"""

import asyncio
import base64
from typing import Any

from .config import LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY
import httpx


def _auth_header() -> str:
    creds = f"{LANGFUSE_PUBLIC_KEY}:{LANGFUSE_SECRET_KEY}"
    return "Basic " + base64.b64encode(creds.encode()).decode()


async def fetch_traces_async(
    user_id: str,
    from_timestamp: str,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """
    Fetch Langfuse traces for a user after a given timestamp.
    Returns list of {id, name, timestamp, input, output}.
    """
    url = f"{LANGFUSE_BASE_URL}/api/public/traces"
    params = {
        "userId": user_id,
        "fromTimestamp": from_timestamp,
        "limit": limit,
    }
    headers = {"Authorization": _auth_header()}

    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.get(url, params=params, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            traces = data.get("data", [])
            return [
                {
                    "id": t.get("id"),
                    "name": t.get("name"),
                    "timestamp": t.get("timestamp"),
                    "input": t.get("input"),
                    "output": t.get("output"),
                    "metadata": t.get("metadata", {}),
                }
                for t in traces
            ]
        except httpx.HTTPStatusError:
            return []
        except Exception:
            return []


async def fetch_trace_by_id_async(trace_id: str) -> dict[str, Any] | None:
    url = f"{LANGFUSE_BASE_URL}/api/public/traces/{trace_id}"
    headers = {"Authorization": _auth_header()}
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            return resp.json()
        except Exception:
            return None


def fetch_traces(user_id: str, from_timestamp: str, limit: int = 20) -> list[dict]:
    return asyncio.run(fetch_traces_async(user_id, from_timestamp, limit))


def fetch_traces_for_results(results: list[dict]) -> dict[str, list[dict]]:
    """
    Fetch Langfuse traces for all conversation results.
    Returns dict keyed by conversation_id → list of traces.
    """

    async def _fetch_all():
        tasks = [
            fetch_traces_async(
                user_id=r["user_id"],
                from_timestamp=r["start_timestamp"],
                limit=len(r["turns"]) + 2,
            )
            for r in results
        ]
        return await asyncio.gather(*tasks)

    all_traces = asyncio.run(_fetch_all())
    return {r["conversation_id"]: traces for r, traces in zip(results, all_traces)}
