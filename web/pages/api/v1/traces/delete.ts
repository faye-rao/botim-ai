import type { NextApiRequest, NextApiResponse } from "next";

const BASE_URL = process.env.LANGFUSE_BASE_URL || "http://localhost:3000";

function authHeader() {
  const creds = Buffer.from(`${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`).toString(
    "base64"
  );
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

  const url = `${BASE_URL}/api/public/traces`;

  try {
    const langfuseRes = await fetch(url, {
      method: "DELETE",
      headers: {
        Authorization: authHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ traceIds: ids }),
    });

    const responseText = await langfuseRes.text();
    console.log(`[delete traces] status=${langfuseRes.status} body=${responseText}`);

    if (!langfuseRes.ok && langfuseRes.status !== 202) {
      return res.status(502).json({
        message: "Langfuse deletion failed",
        langfuseStatus: langfuseRes.status,
        langfuseBody: responseText,
      });
    }

    return res.status(200).json({
      message: "Deletion queued successfully",
      count: ids.length,
      langfuseStatus: langfuseRes.status,
    });
  } catch (err: any) {
    console.error("[delete traces] fetch error:", err);
    return res.status(500).json({ message: "Internal error", error: err?.message });
  }
}
