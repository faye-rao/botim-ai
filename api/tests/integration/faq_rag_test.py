"""
faq_rag_test.py

Runs 6 sequential FAQ test cases against the streaming chat endpoint.
Each test targets a different KB category and query style.
"""

import json
import os
from pathlib import Path
import time

from dotenv import load_dotenv
import httpx

load_dotenv(dotenv_path=Path(__file__).parent.parent.parent / ".env")

BASE_URL = os.getenv("BASE_URL", "http://localhost:5000")
USER_ID = "100000079354"
TICKET_ID = "TKT-RAG-TEST"

_RUN_ID = int(time.time())

TEST_CASES = [
    {
        "id": "TC-01",
        "category": "Bills & Recharges - exact match",
        "expected_faq": "faq-254",
        "user_input": "What is the Bills and Recharges Service?",
        "session_id": f"session-rag-tc01-{_RUN_ID}",
    },
    {
        "id": "TC-02",
        "category": "Bills & Recharges - paraphrase",
        "expected_faq": "faq-256",
        "user_input": "How can I pay my electricity or phone bill through Botim?",
        "session_id": f"session-rag-tc02-{_RUN_ID}",
    },
    {
        "id": "TC-03",
        "category": "Bills & Recharges - semantic",
        "expected_faq": "faq-259",
        "user_input": "Is paying bills on Botim free or are there extra charges?",
        "session_id": f"session-rag-tc03-{_RUN_ID}",
    },
    {
        "id": "TC-04",
        "category": "Aani - exact match",
        "expected_faq": "faq-42",
        "user_input": "What is Aani?",
        "session_id": f"session-rag-tc04-{_RUN_ID}",
    },
    {
        "id": "TC-05",
        "category": "SNPL - paraphrase",
        "expected_faq": "faq-117",
        "user_input": "When is my first SNPL repayment due?",
        "session_id": f"session-rag-tc05-{_RUN_ID}",
    },
    {
        "id": "TC-06",
        "category": "Prepaid card - semantic",
        "expected_faq": "faq-15",
        "user_input": "How many days until my physical Botim card arrives?",
        "session_id": f"session-rag-tc06-{_RUN_ID}",
    },
]


def run_test(case: dict) -> dict:
    """Sends a single test case to /agent/chat/stream and collects the done event."""
    payload = {
        "user_input": case["user_input"],
        "user_id": USER_ID,
        "ticket_id": TICKET_ID,
        "session_id": case["session_id"],
        "is_admin": True,
        "input_channel": "text",
    }

    response_text = None
    domain = None
    tool_result = None

    try:
        with (
            httpx.Client(timeout=120.0) as client,
            client.stream(
                "POST", f"{BASE_URL}/agent/chat/stream", json=payload
            ) as stream,
        ):
            for line in stream.iter_lines():
                if not line.startswith("data:"):
                    continue
                raw = line[len("data:") :].strip()
                if not raw:
                    continue
                try:
                    data = json.loads(raw)
                except json.JSONDecodeError:
                    continue

                if "tools" in data:
                    for t in data.get("tools", []):
                        if t.get("tool") == "query_knowledge_base":
                            tool_result = t.get("result", "")

                if "response" in data and "user_id" in data:
                    response_text = data.get("response")
                    domain = data.get("domain")
    except Exception as e:
        tool_result = f"Request Failure: {e!s}"

    return {
        "response": response_text,
        "domain": domain,
        "tool_result": tool_result,
    }


def main() -> None:
    print("=" * 60)
    print("FAQ RAG Test Suite")
    print("=" * 60)

    passed = failed = 0

    for case in TEST_CASES:
        print(f"\n[{case['id']}] {case['category']}")
        print(f"  Query    : {case['user_input']}")
        print(f"  Expected : {case['expected_faq']}")

        start = time.perf_counter()
        result = run_test(case)
        elapsed = round((time.perf_counter() - start) * 1000)

        kb_hit = case["expected_faq"] in (result["tool_result"] or "")
        status = "PASS" if kb_hit else "FAIL"

        if kb_hit:
            passed += 1
        else:
            failed += 1

        print(f"  KB hit   : {'[HIT]' if kb_hit else '[MISS]'} {case['expected_faq']}")
        print(f"  Domain   : {result['domain']}")
        print(f"  Duration : {elapsed}ms")
        print(f"  Status   : {status}")
        print(f"  Response : {(result['response'] or '')[:120]}...")

    print("\n" + "=" * 60)
    print(f"Results: {passed} passed, {failed} failed out of {len(TEST_CASES)}")
    print("=" * 60)


if __name__ == "__main__":
    main()
