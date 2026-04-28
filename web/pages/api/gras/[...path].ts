import type { NextApiRequest, NextApiResponse } from "next";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:5000";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const segments = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean);
  const subpath = segments.join("/");

  const queryEntries = Object.entries(req.query).filter(([k]) => k !== "path");
  const usp = new URLSearchParams();
  for (const [k, v] of queryEntries) {
    if (Array.isArray(v)) v.forEach((vv) => usp.append(k, String(vv)));
    else if (v !== undefined) usp.set(k, String(v));
  }
  const qs = usp.toString();
  const target = `${BACKEND_URL}/gras/${subpath}${qs ? `?${qs}` : ""}`;

  const init: RequestInit = {
    method: req.method,
    headers: { "Content-Type": "application/json" },
  };
  if (req.method && !["GET", "HEAD"].includes(req.method) && req.body !== undefined) {
    init.body = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
  }

  try {
    const upstream = await fetch(target, init);
    const text = await upstream.text();
    res.status(upstream.status);
    const ct = upstream.headers.get("content-type");
    if (ct) res.setHeader("Content-Type", ct);
    return res.send(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upstream fetch failed";
    return res.status(502).json({ detail: `GRAS proxy: ${message}` });
  }
}
