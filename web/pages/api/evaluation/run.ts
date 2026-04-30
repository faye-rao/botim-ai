import type { NextApiRequest, NextApiResponse } from "next";

const EVAL_SERVICE_URL = process.env.EVAL_SERVICE_URL ?? "http://localhost:8001";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  let backendRes: Response;
  try {
    backendRes = await fetch(`${EVAL_SERVICE_URL}/evaluation/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });
  } catch (err) {
    console.error("Eval service connection error:", err);
    res.write('event: error\ndata: {"error":"Eval service unavailable"}\n\n');
    res.end();
    return;
  }

  if (!backendRes.ok || !backendRes.body) {
    res.write(`event: error\ndata: {"error":"Eval service error ${backendRes.status}"}\n\n`);
    res.end();
    return;
  }

  const reader = backendRes.body.getReader();
  const decoder = new TextDecoder();

  req.on("close", () => reader.cancel());

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
      if (typeof (res as any).flush === "function") (res as any).flush();
    }
  } catch {
    // client disconnected
  } finally {
    res.end();
  }
}
