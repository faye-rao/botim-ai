import { NextResponse } from 'next/server';
import { AccessToken, type VideoGrant } from 'livekit-server-sdk';
import { RoomAgentDispatch, RoomConfiguration } from '@livekit/protocol';

const API_KEY = process.env.LIVEKIT_API_KEY;
const API_SECRET = process.env.LIVEKIT_API_SECRET;
const LIVEKIT_URL = process.env.LIVEKIT_URL;

export const revalidate = 0;

export async function GET(req: Request) {
  if (!LIVEKIT_URL) return new NextResponse('LIVEKIT_URL is not defined', { status: 500 });
  if (!API_KEY) return new NextResponse('LIVEKIT_API_KEY is not defined', { status: 500 });
  if (!API_SECRET) return new NextResponse('LIVEKIT_API_SECRET is not defined', { status: 500 });

  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId') ?? 'anonymous';
  const sessionId = searchParams.get('sessionId');
  const ticketId = searchParams.get('ticketId');

  const attributes: Record<string, string> = { isAdmin: 'true', userId };
  if (sessionId) attributes.sessionId = sessionId;
  if (ticketId) attributes.ticketId = ticketId;

  const roomName = `room_${Math.floor(Math.random() * 10_000)}`;

  const at = new AccessToken(API_KEY, API_SECRET, {
    identity: `user_${Math.floor(Math.random() * 10_000)}`,
    name: 'user',
    attributes,
    ttl: '15m',
  });
  at.addGrant({ room: roomName, roomJoin: true, canPublish: true, canPublishData: true, canSubscribe: true } as VideoGrant);

  // Dispatch our specific named agent when the participant joins
  at.roomConfig = new RoomConfiguration({
    agents: [
      new RoomAgentDispatch({
        agentName: 'elevenlabs-voice-agent',
      }),
    ],
  });

  const participantToken = await at.toJwt();

  return NextResponse.json(
    { serverUrl: LIVEKIT_URL, participantToken },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
