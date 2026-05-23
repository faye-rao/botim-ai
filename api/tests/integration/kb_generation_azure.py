"""
kb_generation_azure.py

Uploads all FAQs from botim-faqs.json to the RAG API.

Steps:
  1. Acquire OAuth2 token
  2. Create index (enableVector=true)
  3. Upload each FAQ to the /files endpoint (QA field used as content)
  4. Run hybrid search to verify
"""

import base64
import json
import os
from pathlib import Path
import time

from dotenv import load_dotenv
import requests
import urllib3

load_dotenv(dotenv_path=Path(__file__).parent.parent.parent / ".env")

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# ── Credentials (read from env) ───────────────────────────────────────────────

_CLIENT_ID = os.getenv("AIRS_CLIENT_ID", "")
_CLIENT_SECRET = os.getenv("AIRS_CLIENT_SECRET", "")
_SCOPE = os.getenv("AIRS_SCOPE", "azureSearchWrite")
_TOKEN_URL = os.getenv(
    "AIRS_TOKEN_URL",
    "https://proxy-uat-ae.botim.me/openapiProxy/api/authserver/oauth2/token?grant_type=client_credentials",
)
_BASE_URL = os.getenv("AIRS_BASE_URL", "http://botimairs.uat.algento.com")

INDEX_NAME = os.getenv("AIRS_INDEX_NAME", "botim-mvp-faq")
FAQ_FILE = (
    Path(__file__).parent.parent
    / "skills"
    / "local"
    / "botim-global-faq"
    / "botim-faqs.json"
)
API_BASE = f"{_BASE_URL}/api/airs/search/v1"

# ── Auth ──────────────────────────────────────────────────────────────────────


def get_access_token() -> str:
    url = f"{_TOKEN_URL}&scope={_SCOPE}"
    auth_str = f"{_CLIENT_ID}:{_CLIENT_SECRET}"
    encoded = base64.b64encode(auth_str.encode()).decode()

    resp = requests.post(
        url,
        headers={"Authorization": f"Basic {encoded}"},
        verify=False,  # nosec B501
        timeout=10,
    )
    resp.raise_for_status()
    token = resp.json().get("data", {}).get("access_token")
    if not token:
        raise RuntimeError(f"Failed to acquire token: {resp.text}")
    print(f"  Token acquired: {token[:20]}...")
    return token


# ── Index ─────────────────────────────────────────────────────────────────────


def create_index(token: str) -> None:
    resp = requests.post(
        f"{API_BASE}/indexes",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json={"name": INDEX_NAME, "enableVector": True},
        verify=False,  # nosec B501
        timeout=15,
    )
    print(f"  Index create response ({resp.status_code}): {resp.text}")
    if resp.status_code not in (200, 201):
        raise RuntimeError("Failed to create index")


# ── Upload ────────────────────────────────────────────────────────────────────


def upload_faqs(token: str, faqs: list) -> None:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    ok = fail = 0

    for faq in faqs:
        file_id = f"faq-{faq['id']}"
        payload = {
            "fileId": file_id,
            "indexName": INDEX_NAME,
            "content": faq["QA"],
            "chunking": {"enabled": False},
            "metadata": {
                "id": faq["id"],
                "language": faq.get("language", "en"),
            },
        }

        resp = requests.post(
            f"{API_BASE}/files",
            headers=headers,
            json=payload,
            verify=False,  # nosec B501
            timeout=15,
        )

        if resp.status_code in (200, 201):
            ok += 1
        else:
            fail += 1
            print(f"  [FAIL] faq-{faq['id']}: {resp.status_code} {resp.text[:100]}")

        if ok % 50 == 0 and ok > 0:
            print(f"  {ok} uploaded, {fail} failed...")
            time.sleep(0.5)

    print(f"\n  Total: {ok} succeeded, {fail} failed")


# ── Search test ───────────────────────────────────────────────────────────────


def test_search(token: str, query: str = "What is KYC?") -> None:
    print(f"\n  Query: '{query}'")
    resp = requests.post(
        f"{API_BASE}/search/hybrid",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json={
            "query": query,
            "indexName": INDEX_NAME,
            "topK": 3,
            "enableSemanticRanker": True,
            "includeCaptions": True,
        },
        verify=False,  # nosec B501
        timeout=15,
    )
    print(f"  Search response ({resp.status_code}):")
    try:
        print(json.dumps(resp.json(), indent=2, ensure_ascii=False))
    except Exception:
        print(resp.text)


# ── Main ──────────────────────────────────────────────────────────────────────


def main() -> None:
    print(f"Index name: {INDEX_NAME}")
    print(f"FAQ file: {FAQ_FILE}")

    faqs = json.loads(FAQ_FILE.read_text(encoding="utf-8"))
    print(f"Total FAQs: {len(faqs)}")

    print("\nStep 1: Acquiring token...")
    token = get_access_token()

    print("\nStep 2: Creating index...")
    create_index(token)

    print("\nStep 3: Uploading FAQs...")
    upload_faqs(token, faqs)

    print("\nStep 4: Waiting 5 seconds for indexing...")
    time.sleep(5)

    print("\nStep 5: Running search tests...")
    test_search(token, "What is KYC?")
    test_search(token, "How do I send money internationally?")

    print(f"\nDone. Index name: {INDEX_NAME}")
    print("To delete:")
    print(f"  DELETE {API_BASE}/indexes/{INDEX_NAME}")


if __name__ == "__main__":
    main()
