from __future__ import annotations

from datetime import timedelta
import os
import secrets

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
    user_id: str = Query(default="anonymous", alias="userId"),
    session_id: str | None = Query(default=None, alias="sessionId"),
    ticket_id: str | None = Query(default=None, alias="ticketId"),
):
    if not LIVEKIT_URL:
        raise HTTPException(status_code=500, detail="LIVEKIT_URL is not defined")
    if not API_KEY:
        raise HTTPException(status_code=500, detail="LIVEKIT_API_KEY is not defined")
    if not API_SECRET:
        raise HTTPException(status_code=500, detail="LIVEKIT_API_SECRET is not defined")

    room_name = f"room_{secrets.randbelow(10000)}"
    identity = f"user_{secrets.randbelow(10000)}"

    attributes: dict[str, str] = {"isAdmin": "true", "userId": user_id}
    if session_id:
        attributes["sessionId"] = session_id
    if ticket_id:
        attributes["ticketId"] = ticket_id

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
                agents=[
                    RoomAgentDispatch(
                        agent_name=os.getenv("VOICE_AGENT_NAME", "aop-voice-agent")
                    )
                ],
            )
        )
    )

    participant_token = token.to_jwt()

    return {"serverUrl": LIVEKIT_URL, "participantToken": participant_token}
