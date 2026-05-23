from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv
from langchain_core.tools import tool

# api/core/native_tools.py -> parent = api/core/ -> parent = api/ -> .env
env_path = Path(__file__).parent.parent / ".env"
load_dotenv(dotenv_path=env_path)

import httpx  # noqa: E402

from api.core.token_manager import airs_token_manager  # noqa: E402

_HTTP_OK = 200

AIRS_BASE_URL = os.getenv("AIRS_BASE_URL")
AIRS_INDEX_NAME = os.getenv("AIRS_INDEX_NAME")
AIRS_RERANKER_THRESHOLD = float(os.getenv("AIRS_RERANKER_THRESHOLD", "2.0"))


@tool
async def query_knowledge_base(user_query: str) -> str:
    """Search the Botim knowledge base (FAQ) for answers to user questions.
    Returns highly relevant document contents.
    """
    try:
        token = await airs_token_manager.get_token()
        url = f"{AIRS_BASE_URL}/api/airs/search/v1/search/hybrid"
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        payload = {
            "query": user_query,
            "indexName": AIRS_INDEX_NAME,
            "topK": 5,
            "enableSemanticRanker": True,
            "includeCaptions": True,
        }

        async with httpx.AsyncClient(verify=False) as client:  # noqa: S501 # nosec B501
            resp = await client.post(url, headers=headers, json=payload, timeout=15.0)
            if resp.status_code == _HTTP_OK:
                resp_json = resp.json()
                data_field = resp_json.get("data")
                if not data_field:
                    return "No data returned from search service."

                results = data_field.get("results", [])
                results = sorted(
                    results, key=lambda x: x.get("rerankerScore", 0), reverse=True
                )

                relevant_docs = []
                for res in results:
                    score = res.get("rerankerScore", 0)
                    if score >= AIRS_RERANKER_THRESHOLD:
                        file_id = res.get("fileId", "unknown")
                        content = res.get("content", "")
                        relevant_docs.append(f"[{file_id}]: {content}")

                if not relevant_docs:
                    return "No highly relevant information found in the knowledge base."

                return "\n\n".join(relevant_docs)
            else:
                return f"AIRS Search Error: {resp.status_code}"

    except Exception as e:
        return f"RAG Pipeline Failure: {e!s}"


# Registry
from langchain_core.tools import BaseTool  # noqa: E402

NATIVE_TOOLS: dict[str, BaseTool] = {"query_knowledge_base": query_knowledge_base}
