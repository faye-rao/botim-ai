import type { NextApiRequest, NextApiResponse } from 'next';
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';

const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY ?? '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET ?? '';
const LIVEKIT_URL = process.env.LIVEKIT_URL ?? 'ws://localhost:7880';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { room, identity, attributes } = req.body as {
    room?: string;
    identity?: string;
    attributes?: Record<string, string | boolean>;
  };
  if (!room || !identity) {
    return res.status(400).json({ error: 'room and identity are required' });
  }

  // LiveKit attributes değerleri string olmalı
  const stringAttributes = attributes
    ? Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, String(v)]))
    : undefined;

  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name: 'user',
    ttl: '10m',
    attributes: stringAttributes,
  });
  at.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true });

  // Dispatch our specific named agent when the participant joins
  at.roomConfig = new RoomConfiguration({
    agents: [
      new RoomAgentDispatch({
        agentName: 'elevenlabs-voice-agent',
      }),
    ],
  });

  const token = await at.toJwt();
  // Normalize URL: livekit-client expects ws:// or wss://
  const wsUrl = LIVEKIT_URL.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
  return res.status(200).json({ token, url: wsUrl });
}
