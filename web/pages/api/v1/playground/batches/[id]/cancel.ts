import type { NextApiRequest, NextApiResponse } from "next";
import { batches } from "../../../../../lib/batchStore";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { id } = req.query as { id: string };
  const batch = batches.get(id);
  if (!batch) return res.status(404).json({ error: "Not found" });

  if (batch.status !== "running" && batch.status !== "queued") {
    return res.status(400).json({ error: `Cannot cancel a batch with status '${batch.status}'` });
  }

  batch.status = "cancelled";
  res.json({ ok: true });
}
