import asyncio
import os
import httpx
import logging
from typing import Optional

logger = logging.getLogger(__name__)

CS_TOKEN_URL     = os.getenv("CS_CONNECTOR_TOKEN_URL", "")
CS_CLIENT_ID     = os.getenv("CS_CONNECTOR_CLIENT_ID", "")
CS_CLIENT_SECRET = os.getenv("CS_CONNECTOR_CLIENT_SECRET", "")


def _extract_token(body: dict) -> tuple[str, int]:
    """
    Parse the access token and expiry from an OAuth2 token response.

    Handles two shapes:
      - Wrapped:  {"data": {"access_token": "...", "expires_in": 3600}}
      - Standard: {"access_token": "...", "expires_in": 3600}
    """
    payload = body.get("data", body)
    token = payload["access_token"]
    expires_in = int(payload.get("expires_in", 3600))
    return token, expires_in


class TokenManager:
    def __init__(self):
        # Pre-configured static token — useful when the token endpoint is
        # unavailable or not yet set up (dev/UAT environments).
        # Dynamic acquisition will replace this once it succeeds.
        self.token: Optional[str] = os.getenv("CS_CONNECTOR_TOKEN") or None
        self._task: Optional[asyncio.Task] = None

    async def start(self, timeout: float = 15.0) -> Optional[str]:
        """
        Start the background refresh loop and wait up to `timeout` seconds for
        the first token.

        If a static CS_CONNECTOR_TOKEN is already set, returns immediately
        without waiting. Dynamic acquisition still runs in the background to
        keep the token fresh.

        Returns the token, or None if no token could be obtained.
        """
        if self.token:
            # Static token already available — start refresh loop silently
            # in the background so it gets rotated when credentials are set.
            if not self._task and CS_TOKEN_URL and CS_CLIENT_ID and CS_CLIENT_SECRET:
                self._task = asyncio.create_task(self._refresh_loop())
            return self.token

        if not CS_TOKEN_URL or not CS_CLIENT_ID or not CS_CLIENT_SECRET:
            logger.warning(
                "CS token credentials not configured — proceeding without auth. "
                "Set CS_CONNECTOR_TOKEN (static) or the three CS_CONNECTOR_TOKEN_URL / "
                "CS_CONNECTOR_CLIENT_ID / CS_CONNECTOR_CLIENT_SECRET vars."
            )
            return None

        if not self._task:
            self._task = asyncio.create_task(self._refresh_loop())

        try:
            await asyncio.wait_for(self._wait_for_token(), timeout=timeout)
        except asyncio.TimeoutError:
            logger.warning(
                "CS token not acquired within %.0fs — proceeding without auth", timeout
            )
        return self.token

    async def _wait_for_token(self):
        while self.token is None:
            await asyncio.sleep(0.1)

    async def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None

    async def _refresh_loop(self):
        while True:
            try:
                logger.info("Fetching new CS Connector access token...")
                async with httpx.AsyncClient() as client:
                    resp = await client.post(
                        CS_TOKEN_URL,
                        data={
                            "grant_type": "client_credentials",
                            "client_id": CS_CLIENT_ID,
                            "client_secret": CS_CLIENT_SECRET,
                        },
                        headers={"Content-Type": "application/x-www-form-urlencoded"},
                    )
                    resp.raise_for_status()
                    body = resp.json()
                    self.token, expires_in = _extract_token(body)

                sleep_time = max(expires_in - 60, 60)
                logger.info("CS token acquired, refreshing in %ds", sleep_time)
                await asyncio.sleep(sleep_time)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Error fetching CS token: %s", e)
                await asyncio.sleep(10)


token_manager = TokenManager()