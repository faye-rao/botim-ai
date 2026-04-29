import type { NextApiRequest, NextApiResponse } from 'next';

const EVAL_SERVICE_URL = process.env.EVAL_SERVICE_URL ?? 'http://localhost:8001';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { runId } = req.query as { runId: string };

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  let backendRes: Response;
  try {
    backendRes = await fetch(`${EVAL_SERVICE_URL}/stream/${runId}`);
  } catch {
    res.write('data: {"type":"error","message":"Evaluation service unavailable"}\n\n');
    res.end();
    return;
  }

  if (!backendRes.ok || !backendRes.body) {
    res.write(`data: {"type":"error","message":"Stream error ${backendRes.status}"}\n\n`);
    res.end();
    return;
  }

  const reader = backendRes.body.getReader();
  const decoder = new TextDecoder();
  req.on('close', () => reader.cancel());

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
      if (typeof (res as any).flush === 'function') (res as any).flush();
    }
  } catch {
    // client disconnected
  } finally {
    res.end();
  }
}
