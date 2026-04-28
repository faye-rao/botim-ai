export const ROUTES = {
  playground: "/playground",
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
