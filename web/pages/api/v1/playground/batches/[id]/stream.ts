import type { NextApiRequest, NextApiResponse } from "next";
import { batches, batchEventLog, getBatchEmitter } from "../../../../../lib/batchStore";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const { id } = req.query as { id: string };
  const batch = batches.get(id);
  if (!batch) return res.status(404).json({ error: "Not found" });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const write = (event: string, data: unknown) => {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (typeof (res as any).flush === "function") (res as any).flush();
    } catch {}
  };

  // Replay historical events
  const log = batchEventLog.get(id) ?? [];
  for (const e of log) write(e.event, e.data);

  // If already done, close
  if (["completed", "cancelled", "errored"].includes(batch.status)) {
    res.end();
    return;
  }

  // Subscribe to future events
  const emitter = getBatchEmitter(id);
  const onEvent = ({ event, data }: { event: string; data: unknown }) => {
    write(event, data);
    if (event === "batch.completed") res.end();
  };
  emitter.on("event", onEvent);

  req.on("close", () => emitter.off("event", onEvent));
}
