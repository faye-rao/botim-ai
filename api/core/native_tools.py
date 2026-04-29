from __future__ import annotations

import os

import httpx
from langchain_core.tools import BaseTool, tool

_HTTP_OK = 200

AZURE_SEARCH_ENDPOINT = os.environ.get("AZURE_SEARCH_ENDPOINT")
AZURE_SEARCH_INDEX = os.environ.get("AZURE_SEARCH_INDEX")
AZURE_SEARCH_API_KEY = os.environ.get("AZURE_SEARCH_API_KEY")


@tool
async def query_knowledge_base(user_query: str) -> list[str]:
    """Search the Botim knowledge base via Azure AI Search and return top matching FAQ answers."""
    if not AZURE_SEARCH_ENDPOINT or not AZURE_SEARCH_API_KEY:
        return [
            "Search Failure: Azure AI Search credentials are not configured in the environment."
        ]

    url = f"{AZURE_SEARCH_ENDPOINT}/indexes/{AZURE_SEARCH_INDEX}/docs/search?api-version=2023-11-01"
    headers = {"Content-Type": "application/json", "api-key": AZURE_SEARCH_API_KEY}
    payload = {"search": user_query, "top": 3}

    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(
                url, headers=headers, json=payload, timeout=10.0
            )
            if response.status_code == _HTTP_OK:
                data = response.json()
                results = data.get("value", [])

                # Extract the 'answer' field natively from Azure Search results
                answers = []
                for doc in results:
                    ans = doc.get("answer") or doc.get("chunk")
                    if ans:
                        answers.append(ans)
                return answers
            else:
                return [f"Search Error: Received status code {response.status_code}"]
    except Exception as e:
        return [f"Search Failure: Could not reach the knowledge base - {e!s}"]


# Registry for real native tools (unlike mock_tools)
NATIVE_TOOLS: dict[str, BaseTool] = {
    "query_knowledge_base": query_knowledge_base,
}
