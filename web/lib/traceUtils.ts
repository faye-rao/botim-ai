import { langfuseFetch } from "./langfuse";

export interface ConversationMessage {
  type: "human" | "ai";
  content: string;
}

export interface TraceRow {
  id: string;
  inputMessage: string;
  conversation: ConversationMessage[];
  domain: string;
  channel: string;
  toolNames: string[];
  latencyMs: number;
  totalCost: number;
  timestamp: string;
  status: string;
  errorMessage: string | null;
  guardrailResult: string | null;
  userId: string;
  sessionId: string;
  langfuseUrl: string;
}

export interface TracesResult {
  traces: TraceRow[];
  totalItems: number;
  totalPages: number;
  page: number;
  limit: number;
  statusOptions: string[];
  domainOptions: string[];
}

const LIMIT = 10;
const langfuseHost = process.env.LANGFUSE_BASE_URL || "http://localhost:3000";

export function channelFromTags(tags: string[]): string {
  for (const tag of tags) {
    const t = tag.toLowerCase();
    if (t.includes("voice")) return "voice";
    if (t.includes("call")) return "call";
    if (t.includes("chat")) return "chat";
  }
  return "chat";
}

function mapTrace(t: any): TraceRow {
  const out =
    typeof t.output === "string"
      ? (() => {
          try {
            return JSON.parse(t.output);
          } catch {
            return {};
          }
        })()
      : (t.output ?? {});

  const errorMessage: string | null = out.error_message ?? null;
  const guardrailResultValue: string = out.guardrail_result?.result ?? "unknown";
  const guardrailResult: string | null =
    guardrailResultValue !== "passed" && out.guardrail_result != null
      ? JSON.stringify(out.guardrail_result, null, 2)
      : null;

  const status: string = errorMessage ? "error" : guardrailResultValue;

  const inputMeta = t.input?.metadata ?? {};
  const rawChannel: string = inputMeta.input_channel ?? channelFromTags(t.tags ?? []);
  const channelKey = (() => {
    const c = rawChannel.toLowerCase().trim();
    if (c === "voice") return "voice";
    if (c === "call" || c.includes("600")) return "call";
    return "chat";
  })();

  const inputMsg = t.input?.messages?.[0];
  const inputMessage: string = typeof inputMsg?.content === "string" ? inputMsg.content.trim() : "";

  const rawMessages: any[] = Array.isArray(out.messages) ? out.messages : [];
  const conversation: ConversationMessage[] = rawMessages
    .filter((m: any) => m?.type === "human" || m?.type === "ai")
    .map((m: any) => ({
      type: m.type as "human" | "ai",
      content: typeof m.content === "string" ? m.content.trim() : "",
    }))
    .filter((m) => m.content.length > 0);

  const toolNames: string[] = Array.isArray(out.tools_used)
    ? out.tools_used.map((t: any) => String(t).trim()).filter(Boolean)
    : [];

  return {
    id: t.id,
    inputMessage,
    conversation,
    domain: (out.current_domain ?? "unknown").toLowerCase().trim(),
    channel: channelKey,
    toolNames,
    latencyMs: typeof t.latency === "number" && t.latency > 0 ? Math.round(t.latency * 1000) : 0,
    totalCost: typeof t.totalCost === "number" ? t.totalCost : 0,
    timestamp: t.timestamp ?? t.createdAt ?? new Date().toISOString(),
    status,
    errorMessage,
    guardrailResult,
    userId: t.userId ?? "",
    sessionId: t.sessionId ?? "",
    langfuseUrl: t.htmlPath ? `${langfuseHost}${t.htmlPath}` : `${langfuseHost}/trace/${t.id}`,
  };
}

export async function fetchTraces(query: {
  page?: string | number;
  userId?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<TracesResult> {
  const page = Math.max(1, Number(query.page ?? 1));
  const params = new URLSearchParams({ limit: String(LIMIT), page: String(page) });
  if (query.userId) params.set("userId", String(query.userId));
  if (query.fromDate) params.set("fromTimestamp", new Date(String(query.fromDate)).toISOString());
  if (query.toDate) params.set("toTimestamp", new Date(String(query.toDate) + "T23:59:59Z").toISOString());

  const data = await langfuseFetch<any>(`/traces?${params.toString()}`);
  const traces: TraceRow[] = (data.data ?? []).map(mapTrace);

  return {
    traces,
    totalItems: data.meta?.totalItems ?? 0,
    totalPages: data.meta?.totalPages ?? 1,
    page,
    limit: LIMIT,
    statusOptions: [...new Set(traces.map((t) => t.status))].sort(),
    domainOptions: [...new Set(traces.map((t) => t.domain).filter((d) => d !== "unknown"))].sort(),
  };
}
