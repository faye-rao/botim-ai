import { EventEmitter } from "events";
import { SCENARIO_CATALOG } from "./scenarios";

// ── Types ───────────────────────────────────────────────────────────────────
export type BatchStatus = "queued" | "running" | "completed" | "errored" | "cancelled";
export type FailureReason =
  | "misroute"
  | "missing_data"
  | "tool_error"
  | "hallucination"
  | "timeout"
  | "infinite_loop"
  | "other";

export interface BatchSessionResult {
  sessionId: string;
  scenarioId: string;
  index: number;
  status: "running" | "completed" | "errored" | "aborted";
  success: boolean | null;
  failureReason?: FailureReason;
  latencyMs?: number;
  agentResponse?: string;
  startedAt: string;
  endedAt?: string;
}

export interface BatchAggregate {
  total: number;
  completed: number;
  failed: number;
  successRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  failureDistribution: Record<string, number>;
  byScenario: Record<
    string,
    { successRate: number; avgLatencyMs: number; count: number; lastFailureReason?: FailureReason }
  >;
}

export interface BatchRun {
  id: string;
  agentVersion: string;
  scenarioIds: string[];
  persona: string;
  concurrency: number;
  tag?: string;
  startedAt: string;
  endedAt?: string;
  status: BatchStatus;
  aggregate?: BatchAggregate;
}

export interface StoredEvent {
  event: string;
  data: unknown;
}

// ── In-memory state ──────────────────────────────────────────────────────────
export const batches = new Map<string, BatchRun>();
export const batchResults = new Map<string, BatchSessionResult[]>();
export const batchEventLog = new Map<string, StoredEvent[]>();
export const batchEmitters = new Map<string, EventEmitter>();

// ── Helpers ──────────────────────────────────────────────────────────────────
export function getBatchEmitter(id: string): EventEmitter {
  if (!batchEmitters.has(id)) batchEmitters.set(id, new EventEmitter().setMaxListeners(100));
  return batchEmitters.get(id)!;
}

export function emitBatchEvent(id: string, event: string, data: unknown) {
  const log = batchEventLog.get(id) ?? [];
  log.push({ event, data });
  batchEventLog.set(id, log);
  getBatchEmitter(id).emit("event", { event, data });
}

export function computeAggregate(results: BatchSessionResult[], total: number): BatchAggregate {
  const completed = results.filter((r) => r.status !== "running");
  const passed = completed.filter((r) => r.success === true);
  const failed = completed.filter((r) => r.success === false);
  const lats = completed
    .filter((r) => r.latencyMs != null)
    .map((r) => r.latencyMs!)
    .sort((a, b) => a - b);

  const avgLatencyMs = lats.length ? lats.reduce((s, v) => s + v, 0) / lats.length : 0;
  const p95LatencyMs = lats.length ? (lats[Math.floor(lats.length * 0.95)] ?? lats[lats.length - 1]) : 0;

  const failureDistribution: Record<string, number> = {};
  for (const r of failed) {
    const reason = r.failureReason ?? "other";
    failureDistribution[reason] = (failureDistribution[reason] ?? 0) + 1;
  }

  const byScenario: BatchAggregate["byScenario"] = {};
  for (const r of completed) {
    const key = r.scenarioId;
    if (!byScenario[key]) byScenario[key] = { successRate: 0, avgLatencyMs: 0, count: 0 };
    const entry = byScenario[key];
    const prev = entry.count;
    entry.count++;
    entry.avgLatencyMs = (entry.avgLatencyMs * prev + (r.latencyMs ?? 0)) / entry.count;
    if (!r.success && r.failureReason) entry.lastFailureReason = r.failureReason;
  }
  for (const [key, entry] of Object.entries(byScenario)) {
    const scenarioPassed = completed.filter((r) => r.scenarioId === key && r.success === true).length;
    entry.successRate = scenarioPassed / Math.max(1, entry.count);
  }

  return {
    total,
    completed: completed.length,
    failed: failed.length,
    successRate: passed.length / Math.max(1, completed.length),
    avgLatencyMs: Math.round(avgLatencyMs),
    p95LatencyMs: Math.round(p95LatencyMs),
    failureDistribution,
    byScenario,
  };
}

// ── Agent call ───────────────────────────────────────────────────────────────
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:5000";

async function callAgent(
  scenarioId: string,
  _persona: string,
  sessionId: string
): Promise<{ text: string; latencyMs: number }> {
  const scenario = SCENARIO_CATALOG[scenarioId];
  if (!scenario) throw new Error(`Unknown scenario: ${scenarioId}`);

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 30_000);
  const startMs = Date.now();

  let response: Response;
  try {
    response = await fetch(`${BACKEND_URL}/api/v1/agent/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_input: scenario.initialInput,
        user_id: scenario.userId,
        ticket_id: `batch-${sessionId}`,
        is_admin: true,
        session_id: sessionId,
      }),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok || !response.body) throw new Error(`Agent ${response.status}`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        let eventType = "";
        let data = "";
        for (const line of part.split("\n")) {
          if (line.startsWith("event: ")) eventType = line.slice(7).trim();
          else if (line.startsWith("data: ")) data = line.slice(6).trim();
        }
        if (eventType === "token" && data) {
          try {
            const parsed = JSON.parse(data);
            if (parsed.token) text += parsed.token;
          } catch {}
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  return { text, latencyMs: Date.now() - startMs };
}

// ── Batch execution ──────────────────────────────────────────────────────────
async function processScenario(batchId: string, scenarioId: string, index: number, persona: string) {
  const batch = batches.get(batchId);
  if (!batch || batch.status === "cancelled") return;

  const results = batchResults.get(batchId)!;
  const sessionId = `${batchId}-s${index}`;
  const startedAt = new Date().toISOString();

  // Mark as running
  results[index] = { sessionId, scenarioId, index, status: "running", success: null, startedAt };
  emitBatchEvent(batchId, "batch.session.started", { sessionId, scenarioId, index });

  try {
    const { text, latencyMs } = await callAgent(scenarioId, persona, sessionId);
    const scenario = SCENARIO_CATALOG[scenarioId];
    // Auto-eval: response mentions the success hint keyword
    const success = text.length > 20 && (!scenario.successHint || text.toLowerCase().includes(scenario.successHint));

    results[index] = {
      sessionId,
      scenarioId,
      index,
      status: "completed",
      success,
      latencyMs,
      agentResponse: text.slice(0, 500),
      startedAt,
      endedAt: new Date().toISOString(),
    };
    emitBatchEvent(batchId, "batch.session.completed", { sessionId, scenarioId, success, latencyMs });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    results[index] = {
      sessionId,
      scenarioId,
      index,
      status: "errored",
      success: false,
      failureReason: isTimeout ? "timeout" : "other",
      startedAt,
      endedAt: new Date().toISOString(),
    };
    emitBatchEvent(batchId, "batch.session.completed", {
      sessionId,
      scenarioId,
      success: false,
      failureReason: isTimeout ? "timeout" : "other",
    });
  }

  // Recompute and emit aggregate after each session
  const agg = computeAggregate(results, batch.scenarioIds.length);
  emitBatchEvent(batchId, "batch.aggregate.update", agg);
}

export async function runBatch(batchId: string) {
  const batch = batches.get(batchId);
  if (!batch) return;

  batch.status = "running";
  const results = batchResults.get(batchId)!;
  const concurrency = Math.min(Math.max(1, batch.concurrency), 10);
  const { scenarioIds, persona } = batch;

  // Chunk by concurrency
  for (let i = 0; i < scenarioIds.length; i += concurrency) {
    if ((batch as BatchRun).status === "cancelled") break;
    const chunk = scenarioIds.slice(i, i + concurrency);
    await Promise.all(chunk.map((id, j) => processScenario(batchId, id, i + j, persona)));
  }

  if ((batch as BatchRun).status !== "cancelled") {
    batch.status = "completed";
    batch.endedAt = new Date().toISOString();
    batch.aggregate = computeAggregate(results, scenarioIds.length);
    emitBatchEvent(batchId, "batch.completed", { status: "completed", aggregate: batch.aggregate });
  } else {
    batch.endedAt = new Date().toISOString();
    emitBatchEvent(batchId, "batch.completed", {
      status: "cancelled",
      aggregate: computeAggregate(results, scenarioIds.length),
    });
  }
}
