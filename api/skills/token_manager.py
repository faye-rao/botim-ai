import asyncio
import httpx
import logging

logger = logging.getLogger(__name__)

class TokenManager:
    def __init__(self):
        self.token = None
        self._task = None

    async def start(self):
        if not self._task:
            self._task = asyncio.create_task(self._refresh_loop())
        while self.token is None:
            await asyncio.sleep(0.1)
        return self.token

    async def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None

    async def _refresh_loop(self):
        while True:
            try:
                logger.info("Fetching new MCP access token in background...")
                async with httpx.AsyncClient() as client:
                    resp = await client.post(
                        "https://betaproxy-hk.botim.me:7443/openapiProxy/api/authserver/oauth2/token",
                        data={
                            "grant_type": "client_credentials",
                            "client_id": "bot2eeeMlJwfkYs2l",
                            "client_secret": "Ddvyds5SCLFGUoTf",
                        },
                        headers={"Content-Type": "application/x-www-form-urlencoded"},
                    )
                    data = resp.json()["data"]
                    self.token = data["access_token"]
                    expires_in = int(data.get("expires_in", 3600))
                
                # Renew 60 seconds before expiration
                sleep_time = max(expires_in - 60, 60)
                await asyncio.sleep(sleep_time)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error fetching token: {e}")
                await asyncio.sleep(10)

token_manager = TokenManager()
