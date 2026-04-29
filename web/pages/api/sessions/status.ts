import { NextApiRequest, NextApiResponse } from "next";

const SESSIONS_BASE = process.env.BACKEND_URL || "http://localhost:5000";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).end();
  try {
    const response = await fetch(`${SESSIONS_BASE}/sessions/status`);
    const data = await response.json();
    return res.status(response.status).json(data);
  } catch {
    return res.status(500).json({ error: "Failed to fetch session status" });
  }
}
