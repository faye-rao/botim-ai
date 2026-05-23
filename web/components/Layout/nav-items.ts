export const ROUTES = {
  playground: "/playground",
  sessions: "/sessions",
  scenarios: "/scenarios",
  batches: "/batches",
  tools: "/tools",
  analytics: {
    dashboard: "/analytics/dashboard",
    sessions: "/analytics/sessions",
    traces: "/analytics/traces",
  },
  evaluation: "/evaluation",
  traces: "/traces",
  guardrail: {
    rules: "/rules",
    alerts: "/alerts",
  },
} as const;
