import type { NextApiRequest, NextApiResponse } from 'next';

const EVAL_SERVICE_URL = process.env.EVAL_SERVICE_URL ?? 'http://localhost:8001';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const response = await fetch(`${EVAL_SERVICE_URL}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (err) {
    console.error('Eval service connection error:', err);
    res.status(503).json({ error: 'Evaluation service unavailable' });
  }
}
