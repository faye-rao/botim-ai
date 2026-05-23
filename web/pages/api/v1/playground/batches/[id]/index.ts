import type { NextApiRequest, NextApiResponse } from "next";
import { batches, batchResults } from "../../../../../lib/batchStore";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const { id } = req.query as { id: string };
  const batch = batches.get(id);
  if (!batch) return res.status(404).json({ error: "Not found" });

  const results = batchResults.get(id) ?? [];
  return res.json({ batch, results });
}
