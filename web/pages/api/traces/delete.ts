import type { NextApiRequest, NextApiResponse } from "next";

const BASE_URL = process.env.LANGFUSE_BASE_URL ?? "http://localhost:3000";

function authHeader() {
  const creds = Buffer.from(
    `${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`
  ).toString("base64");
  return `Basic ${creds}`;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  const { ids } = req.body as { ids: string[] };
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ message: "ids array required" });
  }

  const results = await Promise.allSettled(
    ids.map((id) =>
      fetch(`${BASE_URL}/api/public/traces/${id}`, {
        method: "DELETE",
        headers: { Authorization: authHeader() },
      })
    )
  );

  const failed = results
    .map((r, i) => (r.status === "rejected" ? ids[i] : null))
    .filter(Boolean);

  if (failed.length > 0) {
    return res.status(207).json({ message: "Some deletions failed", failed });
  }

  return res.status(200).json({ message: "Deleted successfully", count: ids.length });
}
