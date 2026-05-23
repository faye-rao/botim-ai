import type { NextApiRequest, NextApiResponse } from "next";
import { fetchTraces } from "../../../lib/traceUtils";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  try {
    const result = await fetchTraces({
      page: req.query.page as string,
      userId: req.query.userId as string,
      fromDate: req.query.fromDate as string,
      toDate: req.query.toDate as string,
    });
    return res.status(200).json(result);
  } catch (err: any) {
    console.error("Traces list error:", err);
    return res.status(500).json({ message: "Failed to fetch traces", error: err?.message });
  }
}
