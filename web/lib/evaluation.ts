// API client for the evaluation service.

export interface SkeletonTurn {
  turn: number;
  intent: string;
  expected_skill: string;
  expected_tools: string[];
  expected_sop_action: string;
  fixed_user_text?: string;
}

export interface ParsedSkeleton {
  id: string;
  title: string;
  test_type: "functional" | "guardrail";
  user_id: string;
  background: string;
  persona_ids: string[];
  turns: SkeletonTurn[];
}

export interface MetricResult {
  value: number | null;
  percentage: number | null;
  numerator?: number;
  denominator?: number;
  method?: string;
  raw_score_avg?: number;
  false_positive_rate?: number;
  false_negative_rate?: number;
}

export interface EvalMetrics {
  [key: string]: MetricResult;
}

export interface RunSummary {
  run_id: string;
  generated_at: string;
  total_conversations: number;
  metrics: EvalMetrics;
}

export interface StartEvalPayload {
  target_agent: string | null;
  test_mode: string | null;
  metrics: string[];
  custom_skeletons?: ParsedSkeleton[] | null;
}

export async function startEvalRun(payload: StartEvalPayload): Promise<{ run_id?: string; error?: string }> {
  const res = await fetch("/api/v1/eval/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) return { error: data.error ?? "Failed to start evaluation" };
  return data;
}

export async function fetchEvalSummary(runId: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/v1/eval/summary/${runId}`);
    if (!res.ok) return null;
    return res.text();
  } catch {
    return null;
  }
}

export async function fetchEvalRuns(): Promise<RunSummary[]> {
  try {
    const res = await fetch("/api/v1/eval/runs");
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
