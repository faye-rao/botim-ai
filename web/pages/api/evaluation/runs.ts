import type { NextApiRequest, NextApiResponse } from "next";

const EVAL_SERVICE_URL = process.env.EVAL_SERVICE_URL ?? "http://localhost:8001";

export default async function handler(_req: NextApiRequest, res: NextApiResponse) {
  try {
    const response = await fetch(`${EVAL_SERVICE_URL}/runs`);
    const data = await response.json();
    res.status(response.status).json(data);
  } catch {
    res.status(503).json({ error: "Evaluation service unavailable" });
  }
}
