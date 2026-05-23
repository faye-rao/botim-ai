"""
api/core/token_manager.py

Generic OAuth2 token management.

Two concrete managers:
  - BasicAuthTokenManager        : Basic Auth header + scope in query string (AIRS)
  - ClientCredentialsTokenManager: client_id/secret in form body (CS Connector)

Both support:
  - In-memory caching with expiry buffer
  - Background refresh loop
  - Static fallback token (via env var)
"""

import asyncio
import base64
import logging
import os
import time

import httpx

logger = logging.getLogger(__name__)


# ── Shared helper ─────────────────────────────────────────────────────────────


def _extract_token(body: dict) -> tuple[str, int]:
    """
    Parse the access token and expiry from an OAuth2 token response.

    Handles two shapes:
      - Wrapped:  {"data": {"access_token": "...", "expires_in": 3600}}
      - Standard: {"access_token": "...", "expires_in": 3600}
    """
    payload = body.get("data") or body
    token = payload["access_token"]
    expires_in = int(payload.get("expires_in", 3600))
    return token, expires_in


# ── Base class ────────────────────────────────────────────────────────────────


class BaseTokenManager:
    """
    Shared token cache + refresh loop logic.

    Subclasses implement _fetch_token() to handle the specific OAuth2 flow.
    """

    def __init__(self, static_token: str | None = None):
        self.token: str | None = static_token or None
        self._expires_at: float = 0.0
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None

    # ── Public API ─────────────────────────────────────────────────────────────

    async def get_token(self) -> str:
        """Return a valid token, refreshing synchronously if expired."""
        if self.token and time.time() < self._expires_at:
            return self.token
        async with self._lock:
            # Double-check after acquiring lock
            if self.token and time.time() < self._expires_at:
                return self.token
            token, expires_in = await self._fetch_token()
            self.token = token
            self._expires_at = time.time() + expires_in - 60  # 1 min buffer
        return self.token

    async def start(self, timeout: float = 15.0) -> str | None:
        """
        Startup: acquire the first token and launch a background refresh loop.
        If a static token is already set, returns immediately.
        """
        if self.token and time.time() < self._expires_at:
            self._ensure_refresh_loop()
            return self.token

        if not self._task:
            self._task = asyncio.create_task(self._refresh_loop())

        try:
            await asyncio.wait_for(self._wait_for_token(), timeout=timeout)
        except TimeoutError:
            logger.warning(
                "%s: token not acquired within %.0fs — proceeding without auth",
                self.__class__.__name__,
                timeout,
            )
        return self.token

    async def stop(self):
        """Cancel the background refresh loop."""
        if self._task:
            self._task.cancel()
            self._task = None

    # ── Internal helpers ───────────────────────────────────────────────────────

    def _ensure_refresh_loop(self):
        if not self._task:
            self._task = asyncio.create_task(self._refresh_loop())

    async def _wait_for_token(self):
        while self.token is None:
            await asyncio.sleep(0.1)

    async def _refresh_loop(self):
        while True:
            try:
                logger.info("%s: fetching new token...", self.__class__.__name__)
                token, expires_in = await self._fetch_token()
                self.token = token
                self._expires_at = time.time() + expires_in - 60
                sleep_time = max(expires_in - 60, 60)
                logger.info(
                    "%s: token acquired, refreshing in %ds",
                    self.__class__.__name__,
                    sleep_time,
                )
                await asyncio.sleep(sleep_time)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.exception(
                    "%s: error fetching token: %s", self.__class__.__name__, e
                )
                await asyncio.sleep(10)

    async def _fetch_token(self) -> tuple[str, int]:
        raise NotImplementedError


# ── Concrete: Basic Auth (AIRS) ───────────────────────────────────────────────


class BasicAuthTokenManager(BaseTokenManager):
    """
    OAuth2 token via Basic Auth header + scope in query string.

    Used by: AIRS RAG API
    Token URL format: <url>?grant_type=client_credentials&scope=<scope>
    """

    def __init__(
        self,
        token_url: str,
        client_id: str,
        client_secret: str,
        scope: str,
        static_token: str | None = None,
        verify_ssl: bool = True,
    ):
        super().__init__(static_token=static_token)
        self._token_url = token_url
        self._client_id = client_id
        self._client_secret = client_secret
        self._scope = scope
        self._verify_ssl = verify_ssl

    async def _fetch_token(self) -> tuple[str, int]:
        url = f"{self._token_url}&scope={self._scope}"
        auth_str = f"{self._client_id}:{self._client_secret}"
        encoded = base64.b64encode(auth_str.encode()).decode()
        headers = {"Authorization": f"Basic {encoded}"}

        async with httpx.AsyncClient(verify=self._verify_ssl) as client:
            resp = await client.post(url, headers=headers, timeout=10.0)
            resp.raise_for_status()
            return _extract_token(resp.json())


# ── Concrete: Client Credentials (CS Connector) ───────────────────────────────


class ClientCredentialsTokenManager(BaseTokenManager):
    """
    OAuth2 token via client_id/client_secret in form body.

    Used by: CS Connector MCP
    """

    def __init__(
        self,
        token_url: str,
        client_id: str,
        client_secret: str,
        static_token: str | None = None,
    ):
        super().__init__(static_token=static_token)
        self._token_url = token_url
        self._client_id = client_id
        self._client_secret = client_secret

    async def _fetch_token(self) -> tuple[str, int]:
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                self._token_url,
                data={
                    "grant_type": "client_credentials",
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                },
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                timeout=10.0,
            )
            resp.raise_for_status()
            return _extract_token(resp.json())


# ── Singleton instances ───────────────────────────────────────────────────────

airs_token_manager = BasicAuthTokenManager(
    token_url=os.getenv("AIRS_TOKEN_URL", ""),
    client_id=os.getenv("AIRS_CLIENT_ID", ""),
    client_secret=os.getenv("AIRS_CLIENT_SECRET", ""),
    scope=os.getenv("AIRS_SCOPE", "azureSearchWrite"),
    verify_ssl=False,
)

cs_token_manager = ClientCredentialsTokenManager(
    token_url=os.getenv("CS_CONNECTOR_TOKEN_URL", ""),
    client_id=os.getenv("CS_CONNECTOR_CLIENT_ID", ""),
    client_secret=os.getenv("CS_CONNECTOR_CLIENT_SECRET", ""),
    static_token=os.getenv("CS_CONNECTOR_TOKEN") or None,
)
