import type { NextApiRequest, NextApiResponse } from "next";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:5000";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  // SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // nginx buffer devre dışı

  let backendRes: Response;
  try {
    backendRes = await fetch(`${BACKEND_URL}/agent/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });
  } catch (err) {
    console.error("Backend connection error:", err);
    res.write('event: error\ndata: {"message":"Backend unavailable"}\n\n');
    res.end();
    return;
  }

  if (!backendRes.ok || !backendRes.body) {
    res.write(`event: error\ndata: {"message":"Backend error ${backendRes.status}"}\n\n`);
    res.end();
    return;
  }

  const reader = backendRes.body.getReader();
  const decoder = new TextDecoder();

  // Client bağlantı kesilince backend stream'i de kapat
  req.on("close", () => reader.cancel());

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
      // Buffering varsa flush et
      if (typeof (res as any).flush === "function") (res as any).flush();
    }
  } catch {
    // Client bağlantıyı kesti, normal durum
  } finally {
    res.end();
  }
}
