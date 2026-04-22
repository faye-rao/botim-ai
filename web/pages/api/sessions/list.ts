import { NextApiRequest, NextApiResponse } from 'next';

const SESSIONS_BASE = process.env.SESSIONS_API_BASE_URL ?? 'http://localhost:5000';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end();
  const { user_id } = req.query;
  if (!user_id) return res.status(400).json({ error: 'user_id is required' });

  try {
    const response = await fetch(
      `${SESSIONS_BASE}/sessions?user_id=${encodeURIComponent(String(user_id))}`
    );
    const data = await response.json();
    return res.status(response.status).json(data);
  } catch {
    return res.status(500).json({ error: 'Failed to fetch sessions' });
  }
}
