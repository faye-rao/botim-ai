from datetime import timedelta
import os
import random

from fastapi import APIRouter, HTTPException, Query
from livekit.api import AccessToken, VideoGrants
from livekit.protocol.agent_dispatch import RoomAgentDispatch
from livekit.protocol.room import RoomConfiguration

router = APIRouter(prefix="/livekit", tags=["livekit"])

API_KEY = os.getenv("LIVEKIT_API_KEY", "")
API_SECRET = os.getenv("LIVEKIT_API_SECRET", "")
LIVEKIT_URL = os.getenv("LIVEKIT_URL", "")


@router.get("/token")
async def get_token(
    userId: str = Query(default="anonymous"),
    sessionId: str | None = Query(default=None),
    ticketId: str | None = Query(default=None),
):
    if not LIVEKIT_URL:
        raise HTTPException(status_code=500, detail="LIVEKIT_URL is not defined")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="LIVEKIT_API_KEY is not defined")
    if not API_SECRET:
        raise HTTPException(status_code=500, detail="LIVEKIT_API_SECRET is not defined")

    room_name = f"room_{random.randint(0, 9999)}"
    identity = f"user_{random.randint(0, 9999)}"

    attributes: dict[str, str] = {"isAdmin": "true", "userId": userId}
    if sessionId:
        attributes["sessionId"] = sessionId
    if ticketId:
        attributes["ticketId"] = ticketId

    token = (
        AccessToken(API_KEY, API_SECRET)
        .with_identity(identity)
        .with_name("user")
        .with_attributes(attributes)
        .with_ttl(timedelta(minutes=15))
        .with_grants(
            VideoGrants(
                room_join=True,
                room=room_name,
                can_publish=True,
                can_publish_data=True,
                can_subscribe=True,
            )
        )
        .with_room_config(
            RoomConfiguration(
                agents=[RoomAgentDispatch(agent_name=os.getenv("VOICE_AGENT_NAME", "aop-voice-agent"))],
            )
        )
    )

    participant_token = token.to_jwt()

    return {"serverUrl": LIVEKIT_URL, "participantToken": participant_token}
