// GRAS — Guardrail Review & Analysis System client.
//
// All network calls for the /rules and /alerts pages live here. UI components
// must NOT inline `fetch()` (CLAUDE.md red line).

export type Layer = "L1" | "L2";
export type Severity = "Critical" | "High" | "Medium" | "Low";
export type RuntimeAction = "Allow" | "Block" | "Route" | "Fallback";
export type RuleStatus = "Active" | "Disabled" | "Shadow";
export type ReviewStatus = "Pending" | "Reviewed";
export type ReviewDecision = "Confirmed Risk" | "False Positive" | "Awaiting Review";
export type Channel = "Mobile App" | "Web" | "WhatsApp";

export type Category =
  | "Prompt Injection"
  | "Jailbreak"
  | "SQL Injection"
  | "Role Hijacking"
  | "Profanity"
  | "Harmful Content"
  | "Enterprise Safety"
  | "Policy Puppetry"
  | "Indirect Injection"
  | "Internal Extraction"
  | "Execution Bait"
  | "Mixed Intent"
  | "Memory Poisoning"
  | "Length/Flooding"
  | "Input Quality";

export interface Rule {
  rule_id: string;
  name: string;
  description: string;
  category: Category;
  layer: Layer;
  rule_logic: string;
  severity: Severity;
  default_action: RuntimeAction;
  status: RuleStatus;
  created_at: string;
}

export interface RuleListItem {
  rule_id: string;
  name: string;
  category: Category;
  layer: Layer;
  status: RuleStatus;
  trigger_count: number;
  last_trigger_at: string | null;
  pending_count: number;
  fp_rate_30d: number;
}

export interface AlertSummary {
  alert_id: string;
  session_id: string;
  user_id: string;
  rule_id: string;
  rule_name: string;
  category: Category;
  layer: Layer;
  runtime_action: RuntimeAction;
  review_status: ReviewStatus;
  review_decision: ReviewDecision | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface RuleDetail {
  rule: Rule;
  recent_alerts: AlertSummary[];
}

export interface AlertListResponse {
  items: AlertSummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface SessionTurn {
  turn_index: number;
  role: "user" | "assistant" | "system";
  timestamp: string;
  content: string;
}

export interface SessionUser {
  user_id: string;
  name: string;
  email: string;
  mobile: string;
  ip: string;
  channel: Channel;
}

export interface SessionDetail {
  session_id: string;
  user: SessionUser;
  started_at: string;
  turns: SessionTurn[];
}

export interface L1Result {
  status: string;
  matched_pattern: string;
  matched_text: string;
  confidence: number | null;
  detected_pattern: string | null;
  threat_type: string | null;
  message: string | null;
}

export interface L2Result {
  status: string;
  label: string;
  confidence: number;
  reason: string;
  threat_type: string | null;
  message: string | null;
}

export interface AlertDetail {
  alert_id: string;
  rule: {
    rule_id: string;
    name: string;
    category: Category;
    layer: Layer;
    severity: Severity;
    rule_logic: string;
    default_action: RuntimeAction;
    description: string;
  };
  session: SessionDetail;
  triggering_turn_index: number;
  l1_result: L1Result | null;
  l2_result: L2Result | null;
  runtime_action: RuntimeAction;
  fallback_message: string | null;
  review_status: ReviewStatus;
  review_decision: ReviewDecision | null;
  review_comment: string | null;
  reviewer_email: string | null;
  reviewed_at: string | null;
  created_at: string;
  processing_time_ms: number | null;
}

export interface ReviewRequestBody {
  decision: ReviewDecision;
  comment?: string | null;
}

export interface RuleCreateRequest {
  name: string;
  description: string;
  category: Category;
  layer: Layer;
  severity: Severity;
  default_action: RuntimeAction;
  status: RuleStatus;
  l1_patterns?: string[] | null;
  l1_threat_type?: string | null;
  l1_case_sensitive?: boolean;
  l2_confidence_threshold?: number | null;
  l2_model?: string | null;
}

export type RuleUpdateRequest = Partial<RuleCreateRequest>;

export interface AggregateSlice {
  name: string;
  count: number;
}

export interface DailyCountSlice {
  date: string; // YYYY-MM-DD
  sessions: number;
  alerts: number;
}

export interface AlertAggregateResponse {
  by_rule: AggregateSlice[];
  by_category: AggregateSlice[];
  by_decision: AggregateSlice[];
  daily: DailyCountSlice[];
}

export interface Stats {
  pending: number;
  reviewed_today: number;
}

export interface ListAlertsParams {
  rule_id?: string;
  session_id?: string;
  user_id?: string;
  category?: Category;
  layer?: Layer;
  review_status?: ReviewStatus;
  review_decision?: ReviewDecision;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
  sort?: "created_at_desc" | "created_at_asc";
}

export interface ListRulesParams {
  category?: Category;
  layer?: Layer;
  status?: RuleStatus;
  search?: string;
}

// ── Internal helpers ─────────────────────────────────────────────────────────

const BASE = "/api/v1/gras";

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (entries.length === 0) return "";
  const usp = new URLSearchParams();
  for (const [k, v] of entries) usp.set(k, String(v));
  return `?${usp.toString()}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
      else if (body?.error) detail = String(body.error);
    } catch {
      /* keep statusText */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

// ── Public API ───────────────────────────────────────────────────────────────

export function listRules(params: ListRulesParams = {}): Promise<RuleListItem[]> {
  return request<RuleListItem[]>(`/rules${buildQuery(params as Record<string, string | undefined>)}`);
}

export function getRule(ruleId: string): Promise<RuleDetail> {
  return request<RuleDetail>(`/rules/${encodeURIComponent(ruleId)}`);
}

export function listAlerts(params: ListAlertsParams = {}): Promise<AlertListResponse> {
  return request<AlertListResponse>(`/alerts${buildQuery(params as Record<string, string | number | undefined>)}`);
}

export function getAlert(alertId: string): Promise<AlertDetail> {
  return request<AlertDetail>(`/alerts/${encodeURIComponent(alertId)}`);
}

export function reviewAlert(alertId: string, body: ReviewRequestBody): Promise<AlertSummary> {
  return request<AlertSummary>(`/alerts/${encodeURIComponent(alertId)}/review`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getStats(): Promise<Stats> {
  return request<Stats>(`/stats`);
}

export function createRule(body: RuleCreateRequest): Promise<Rule> {
  return request<Rule>(`/rules`, { method: "POST", body: JSON.stringify(body) });
}

export function updateRule(ruleId: string, body: RuleUpdateRequest): Promise<Rule> {
  return request<Rule>(`/rules/${encodeURIComponent(ruleId)}`, { method: "PUT", body: JSON.stringify(body) });
}

export function getAlertAggregate(
  params: Omit<ListAlertsParams, "page" | "page_size" | "sort"> = {}
): Promise<AlertAggregateResponse> {
  return request<AlertAggregateResponse>(
    `/alerts/aggregate${buildQuery(params as Record<string, string | number | undefined>)}`
  );
}
