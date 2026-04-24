import type { NextApiRequest, NextApiResponse } from 'next';

const BACKEND_URL = process.env.BACKEND_URL ?? 'http://localhost:5000';
const LIVEKIT_URL = process.env.LIVEKIT_URL ?? 'ws://localhost:7880';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { userId, sessionId, ticketId } = req.query as {
    userId?: string;
    sessionId?: string;
    ticketId?: string;
  };

  if (!userId || !sessionId) {
    return res.status(400).json({ error: 'userId and sessionId are required' });
  }

  const params = new URLSearchParams({ userId, sessionId });
  if (ticketId) params.set('ticketId', ticketId);

  let backendRes: Response;
  try {
    backendRes = await fetch(`${BACKEND_URL}/livekit/token?${params}`);
  } catch (err) {
    console.error('Backend connection error:', err);
    return res.status(502).json({ error: 'Backend unavailable' });
  }

  if (!backendRes.ok) {
    return res.status(backendRes.status).json({ error: 'Token did not recieved.' });
  }

  const data = await backendRes.json();

  const wsUrl = (data.serverUrl ?? LIVEKIT_URL)
    .replace(/^http:/, 'ws:')
    .replace(/^https:/, 'wss:');

  return res.status(200).json({ token: data.participantToken, url: wsUrl });
}
