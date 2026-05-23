import type { NextApiRequest, NextApiResponse } from "next";
import { batches, batchResults, batchEventLog, getBatchEmitter, runBatch } from "../../../../lib/batchStore";

function genId() {
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "GET") {
    const list = Array.from(batches.values()).sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
    return res.json(list);
  }

  if (req.method === "POST") {
    const { scenarioIds, agentVersion = "v1.0", persona = "neutral", concurrency = 1, tag } = req.body ?? {};
    if (!Array.isArray(scenarioIds) || scenarioIds.length === 0) {
      return res.status(400).json({ error: "scenarioIds required" });
    }

    const id = genId();
    const batch = {
      id,
      agentVersion,
      scenarioIds,
      persona,
      concurrency: Math.min(Math.max(1, Number(concurrency)), 10),
      tag: tag || undefined,
      startedAt: new Date().toISOString(),
      status: "queued" as const,
    };

    batches.set(id, batch);
    batchResults.set(
      id,
      new Array(scenarioIds.length).fill(null).map((_, i) => ({
        sessionId: `${id}-s${i}`,
        scenarioId: scenarioIds[i],
        index: i,
        status: "running" as const,
        success: null,
        startedAt: new Date().toISOString(),
      }))
    );
    batchEventLog.set(id, []);
    getBatchEmitter(id); // pre-create emitter

    // Fire and forget
    runBatch(id).catch(console.error);

    return res.status(201).json({ id });
  }

  res.status(405).json({ error: "Method not allowed" });
}
