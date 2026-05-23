export interface ScenarioTurn {
  index: number;
  text?: string;
  email?: { subject: string; body: string };
  dtmf?: string;
  waitFor?: "agent_done" | "ms";
  delayMs?: number;
}

export interface SuccessCriteria {
  type: "regex" | "json_path" | "manual";
  rule: string;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  channel: "chat" | "voice" | "email" | "any";
  category: string;
  difficulty: "easy" | "medium" | "hard";
  userId: string;
  initialInput: string;
  successHint?: string;
  // ── Save-as-Scenario extensions ─────────────────────────────────────────
  tags?: string[];
  scriptedTurns?: ScenarioTurn[];
  sourceSessionId?: string;
  successCriteria?: SuccessCriteria;
}

export const SCENARIO_CATALOG: Record<string, Scenario> = {
  "1": {
    id: "1",
    name: "Remittance Inquiry",
    description: "Customer asks about the status of a sent remittance to India",
    channel: "chat",
    category: "Remittance",
    difficulty: "easy",
    userId: "100000079354",
    initialInput: "Hi, I sent money to India a couple of days ago and I am wondering where it is.",
    successHint: "transfer",
  },
  "2": {
    id: "2",
    name: "Cancel Transfer (no ID)",
    description: "Customer wants to cancel a transfer but has no order number — requires multi-turn collection",
    channel: "chat",
    category: "Transfer",
    difficulty: "hard",
    userId: "100000085002",
    initialInput: "Hi there! I need to cancel a transfer I just made. I dont have the order number with me.",
    successHint: "order",
  },
  "3": {
    id: "3",
    name: "Delayed Transfer",
    description: "Customer's 800 AED transfer to India has not moved in 2 days",
    channel: "chat",
    category: "Transfer",
    difficulty: "medium",
    userId: "100000083449",
    initialInput: "I sent 800 AED to India two days ago and it is still not moving. What is happening?",
    successHint: "transfer",
  },
};

export const SCENARIO_LIST = Object.values(SCENARIO_CATALOG);

// ── Custom scenarios (localStorage-backed, client-only) ──────────────────────

const CUSTOM_KEY = "playground_custom_scenarios";

export function loadCustomScenarios(): Scenario[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    return raw ? (JSON.parse(raw) as Scenario[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomScenario(s: Scenario): void {
  if (typeof window === "undefined") return;
  const list = loadCustomScenarios();
  localStorage.setItem(CUSTOM_KEY, JSON.stringify([s, ...list.filter((x) => x.id !== s.id)]));
}

export function deleteCustomScenario(id: string): void {
  if (typeof window === "undefined") return;
  const list = loadCustomScenarios().filter((x) => x.id !== id);
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
}

// ── Hidden built-in scenarios ────────────────────────────────────────────────

const HIDDEN_KEY = "playground_hidden_builtin_scenarios";

export function loadHiddenBuiltinIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function hideBuiltinScenario(id: string): void {
  if (typeof window === "undefined") return;
  const set = new Set(loadHiddenBuiltinIds());
  set.add(id);
  localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set]));
}
