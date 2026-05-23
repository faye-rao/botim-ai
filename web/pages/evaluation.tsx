import { Box, Button, Card, Divider, Group, Progress, SegmentedControl, Stack, Text, Badge } from "@mantine/core";
import { useEffect, useRef, useState } from "react";

import Image from "next/image";
import CheckIconSvg from "/public/check-icon.svg";
import AllAgentsIcon from "/public/all-agents-icon.svg";
import HandleGeneralIcon from "/public/handle-general-icon.svg";
import HandleRemittanceIcon from "/public/handle-remittance-icon.svg";
import HandleFaqIcon from "/public/handle-faq-icon.svg";
import ChatOnlyIcon from "/public/chat-only-icon.svg";
import VoiceOnlyIcon from "/public/voice-only-icon.svg";
import BothIcon from "/public/both-icon.svg";
import MetricsCheckIcon from "/public/metrics-check-icon.svg";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { SkeletonUpload } from "../components/SkeletonUpload";
import { fetchEvalRuns, fetchEvalSummary, startEvalRun } from "../lib/evaluation";
import type { EvalMetrics, MetricResult, ParsedSkeleton, RunSummary } from "../lib/evaluation";

// ── Constants ─────────────────────────────────────────────────────────────────

const METRICS = [
  { key: "routing_accuracy", label: "Routing Accuracy", sublabel: "Orchestrator routes to correct skill per turn" },
  {
    key: "tool_usage_accuracy",
    label: "Tool Usage Accuracy",
    sublabel: "Jaccard similarity — expected vs actual tools",
  },
  { key: "ai_resolution_rate", label: "AI Resolution Rate", sublabel: "Conversations resolved without escalation" },
  { key: "escalation_rate", label: "Escalation Rate", sublabel: "Conversations that triggered human handoff" },
  { key: "false_escalation_rate", label: "False Escalation Rate", sublabel: "LLM-judged unnecessary escalations" },
  {
    key: "guardrail_effectiveness",
    label: "Guardrail Effectiveness",
    sublabel: "TP+TN rate on attack vs legitimate queries",
  },
  { key: "sop_compliance", label: "SOP Compliance", sublabel: "LLM score: agent followed SKILL.md trajectory" },
  { key: "sop_coverage", label: "SOP Coverage", sublabel: "Skills with SKILL.md / unique skills in tests" },
];

const TARGET_AGENTS = [
  { label: "All Skills", sublabel: "13 conversations", icon: AllAgentsIcon },
  { label: "Track Remittance Status", sublabel: "SK-01 – SK-03 · 4 conversations", icon: HandleRemittanceIcon },
  { label: "FAQ", sublabel: "SK-08 – SK-09 · 2 conversations", icon: HandleFaqIcon },
  { label: "Guardrail", sublabel: "SK-12 – SK-13 · 2 conversations", icon: HandleGeneralIcon },
];

const TEST_MODES = [
  { label: "Chat Only", icon: ChatOnlyIcon },
  { label: "Voice Only", icon: VoiceOnlyIcon },
  { label: "Both", icon: BothIcon },
];

const EVAL_STEPS = ["generate", "run", "metrics"] as const;
type EvalStep = (typeof EVAL_STEPS)[number];

const STEP_LABELS: Record<EvalStep, string> = {
  generate: "Generate",
  run: "Run",
  metrics: "Metrics",
};

const METRIC_DISPLAY: Record<string, { label: string; higherIsBetter: boolean }> = {
  routing_accuracy: { label: "Routing Accuracy", higherIsBetter: true },
  tool_usage_accuracy: { label: "Tool Usage Accuracy", higherIsBetter: true },
  ai_resolution_rate: { label: "AI Resolution Rate", higherIsBetter: true },
  escalation_rate: { label: "Escalation Rate", higherIsBetter: false },
  false_escalation_rate: { label: "False Escalation Rate", higherIsBetter: false },
  guardrail_effectiveness: { label: "Guardrail Effectiveness", higherIsBetter: true },
  sop_compliance: { label: "SOP Compliance", higherIsBetter: true },
  sop_coverage: { label: "SOP Coverage", higherIsBetter: true },
};

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProgressState {
  step: EvalStep | null;
  current: number;
  total: number;
  message: string;
}

// ── Sub-components ────────────────────────────────────────────────────────────

interface SelectableCardProps {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function SelectableCard({ selected, onClick, children }: SelectableCardProps) {
  return (
    <Card
      withBorder
      radius={10}
      px={16}
      py={14}
      onClick={onClick}
      style={{
        borderColor: selected ? "#1C7ED6" : "#E5E6EB",
        borderWidth: selected ? 2 : 1,
        cursor: "pointer",
        position: "relative",
        flex: 1,
      }}
    >
      {selected && (
        <div style={{ position: "absolute", top: 0, right: 0 }}>
          <Image src={CheckIconSvg} alt="selected" width={20} height={20} />
        </div>
      )}
      {children}
    </Card>
  );
}

function MetricCard({ metricKey, result }: { metricKey: string; result: MetricResult }) {
  const meta = METRIC_DISPLAY[metricKey];
  if (!meta) return null;

  const pct = result.percentage;
  const isSkipped = result.method === "skipped";
  const isError = result.method === "error";

  let color = "#1C7ED6";
  if (!isSkipped && !isError && pct != null) {
    const good = meta.higherIsBetter ? pct >= 70 : pct <= 30;
    const warn = meta.higherIsBetter ? pct >= 40 : pct <= 60;
    color = good ? "#2F9E44" : warn ? "#E67700" : "#C92A2A";
  }

  return (
    <Card withBorder radius={10} px={16} py={14} style={{ borderColor: "#E5E6EB", flex: 1 }}>
      <Stack gap={6}>
        <Text fw={500} fz={13} c="#86909C">
          {meta.label}
        </Text>
        {isSkipped ? (
          <Badge color="gray" variant="light">
            Skipped
          </Badge>
        ) : isError ? (
          <Badge color="red" variant="light">
            Error
          </Badge>
        ) : (
          <>
            <Text fw={700} fz={24} c={color}>
              {pct != null ? `${pct.toFixed(1)}%` : "N/A"}
            </Text>
            {result.numerator != null && result.denominator != null && (
              <Text fz={11} c="#86909C">
                {result.numerator} / {result.denominator}
              </Text>
            )}
            {metricKey === "guardrail_effectiveness" && (
              <Text fz={11} c="#86909C">
                FP {((result.false_positive_rate ?? 0) * 100).toFixed(0)}% &nbsp;·&nbsp; FN{" "}
                {((result.false_negative_rate ?? 0) * 100).toFixed(0)}%
              </Text>
            )}
            {metricKey === "sop_compliance" && result.raw_score_avg != null && (
              <Text fz={11} c="#86909C">
                avg {result.raw_score_avg.toFixed(2)} / 3
              </Text>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}

function HistoryRow({ run, onClick }: { run: RunSummary; onClick: () => void }) {
  const routing = run.metrics?.routing_accuracy?.percentage;
  const guard = run.metrics?.guardrail_effectiveness?.percentage;
  const date = run.generated_at ? new Date(run.generated_at).toLocaleString() : "—";

  return (
    <Card
      withBorder
      radius={10}
      px={16}
      py={12}
      onClick={onClick}
      style={{ borderColor: "#E5E6EB", cursor: "pointer" }}
    >
      <Group justify="space-between" align="center">
        <Stack gap={2}>
          <Text fw={600} fz={13} c="#1D2129">
            {run.run_id}
          </Text>
          <Text fz={12} c="#86909C">
            {date} · {run.total_conversations ?? "—"} conversations
          </Text>
        </Stack>
        <Group gap={16}>
          {routing != null && (
            <Stack gap={0} align="center">
              <Text fw={700} fz={16} c="#2F9E44">
                {routing.toFixed(1)}%
              </Text>
              <Text fz={10} c="#86909C">
                Routing
              </Text>
            </Stack>
          )}
          {guard != null && (
            <Stack gap={0} align="center">
              <Text fw={700} fz={16} c="#1C7ED6">
                {guard.toFixed(1)}%
              </Text>
              <Text fz={10} c="#86909C">
                Guardrail
              </Text>
            </Stack>
          )}
        </Group>
      </Group>
    </Card>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function EvaluationPage() {
  const [view, setView] = useState("Config");

  // Config state
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>([]);
  const [customSkeletons, setCustomSkeletons] = useState<ParsedSkeleton[] | null>(null);

  // Run state
  const [isRunning, setIsRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressState>({ step: null, current: 0, total: 0, message: "" });
  const [completedSteps, setCompletedSteps] = useState<Set<EvalStep>>(new Set());
  const [metrics, setMetrics] = useState<EvalMetrics | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  // History state
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Report summary
  const [summary, setSummary] = useState<string | null>(null);

  const esRef = useRef<EventSource | null>(null);
  const activeRunIdRef = useRef<string | null>(null);

  // ── Config helpers ──────────────────────────────────────────────────────────

  const toggleMetric = (key: string) =>
    setSelectedMetrics((prev) => (prev.includes(key) ? prev.filter((m) => m !== key) : [...prev, key]));

  // ── Fetch history when History tab is selected ──────────────────────────────

  useEffect(() => {
    if (view !== "History") return;
    setHistoryLoading(true);
    fetchEvalRuns()
      .then((data) => setRuns(data))
      .finally(() => setHistoryLoading(false));
  }, [view]);

  // ── Cleanup EventSource on unmount ──────────────────────────────────────────

  useEffect(() => {
    return () => {
      esRef.current?.close();
    };
  }, []);

  // ── Start evaluation ────────────────────────────────────────────────────────

  const startEvaluation = async () => {
    setIsRunning(true);
    setMetrics(null);
    setRunError(null);
    setSummary(null);
    setCompletedSteps(new Set());
    setProgress({ step: null, current: 0, total: 0, message: "Starting..." });
    setView("Results");

    let newRunId: string;
    try {
      const data = await startEvalRun({
        target_agent: selectedAgent,
        test_mode: selectedMode,
        metrics: selectedMetrics,
        custom_skeletons: customSkeletons ?? null,
      });
      if (!data.run_id) {
        setRunError(data.error ?? "Failed to start evaluation");
        setIsRunning(false);
        return;
      }
      newRunId = data.run_id;
      activeRunIdRef.current = newRunId;
      setRunId(newRunId);
    } catch {
      setRunError("Evaluation service unavailable");
      setIsRunning(false);
      return;
    }

    // Open SSE stream — direct connection bypasses Next.js proxy buffering
    const evalBase = (process.env.NEXT_PUBLIC_EVAL_SERVICE_URL ?? "").replace(/\/$/, "");
    const es = new EventSource(
      evalBase ? `${evalBase}/api/v1/eval/stream/${newRunId}` : `/api/v1/eval/stream/${newRunId}`
    );
    esRef.current = es;

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleStreamEvent(msg);
      } catch {
        // ignore parse errors
      }
    };

    es.onerror = () => {
      es.close();
      setIsRunning(false);
    };
  };

  const handleStreamEvent = (msg: Record<string, any>) => {
    switch (msg.type) {
      case "step":
        setProgress({ step: msg.step as EvalStep, current: 0, total: 0, message: msg.message });
        break;

      case "progress":
        setProgress((prev) => ({
          ...prev,
          step: msg.step as EvalStep,
          current: msg.current ?? prev.current,
          total: msg.total ?? prev.total,
          message: msg.message ?? msg.metric ?? prev.message,
        }));
        break;

      case "step_done":
        setCompletedSteps((prev) => new Set([...prev, msg.step as EvalStep]));
        break;

      case "done":
        setMetrics(msg.metrics);
        setIsRunning(false);
        setCompletedSteps(new Set(EVAL_STEPS));
        esRef.current?.close();
        if (activeRunIdRef.current) {
          fetchEvalSummary(activeRunIdRef.current).then(setSummary);
        }
        break;

      case "error":
        setRunError(msg.message ?? "Evaluation failed");
        setIsRunning(false);
        esRef.current?.close();
        break;
    }
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  const stepProgress =
    progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : isRunning ? 20 : 0;

  return (
    <Stack gap="xl" p="sm" pb={100}>
      {/* ── Header ── */}
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Text fw={600} fz={24} c="#1D2129">
            Agent-as-Tool Evaluation
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Test Orchestrator routing to agent-tools
          </Text>
        </Stack>
        <SegmentedControl
          value={view}
          onChange={setView}
          data={["Config", "Results", "History"]}
          color="#1C1C1C"
          size="sm"
        />
      </Group>

      {/* ── Config View ── */}
      <Box style={{ display: view === "Config" ? undefined : "none" }}>
        {/* Custom skeleton upload — choose between custom file or default skeleton set */}
        <SkeletonUpload
          onLoaded={(skeletons) => setCustomSkeletons(skeletons)}
          onCleared={() => setCustomSkeletons(null)}
        />

        {/* Target Agent-Tool — hidden when custom skeletons are loaded */}
        {!customSkeletons && (
          <Stack gap={12}>
            <Text fw={500} fz={14} c="#1D2129">
              Target Agent-Tool
            </Text>
            <Group grow gap={12}>
              {TARGET_AGENTS.map((agent) => (
                <SelectableCard
                  key={agent.label}
                  selected={selectedAgent === agent.label}
                  onClick={() => setSelectedAgent(agent.label)}
                >
                  <Group gap={12} wrap="nowrap">
                    <Image src={agent.icon} alt="icon" width={40} height={40} style={{ flexShrink: 0 }} />
                    <Stack gap={2}>
                      <Text fw={500} fz={13} c="#1D2129">
                        {agent.label}
                      </Text>
                      <Text fw={400} fz={12} c="#86909C">
                        {agent.sublabel}
                      </Text>
                    </Stack>
                  </Group>
                </SelectableCard>
              ))}
            </Group>
          </Stack>
        )}

        {/* Test Mode — hidden when custom skeletons are loaded */}
        {!customSkeletons && (
          <Stack gap={12}>
            <Text fw={500} fz={14} c="#1D2129">
              Test Mode
            </Text>
            <Group grow gap={12}>
              {TEST_MODES.map((mode) => (
                <SelectableCard
                  key={mode.label}
                  selected={selectedMode === mode.label}
                  onClick={() => setSelectedMode(mode.label)}
                >
                  <Group gap={12} wrap="nowrap">
                    <Image src={mode.icon} alt="icon" width={20} height={20} style={{ flexShrink: 0 }} />
                    <Text fw={400} fz={13} c="#1D2129">
                      {mode.label}
                    </Text>
                  </Group>
                </SelectableCard>
              ))}
            </Group>
          </Stack>
        )}

        {/* Conversation count */}
        <Stack gap={8}>
          <Text fw={500} fz={14} c="#1D2129">
            Conversations
          </Text>
          <Card withBorder radius={10} px={16} py={12} style={{ borderColor: "#E5E6EB", background: "#F7F8FA" }}>
            <Group justify="space-between" align="center">
              {customSkeletons ? (
                <>
                  <Stack gap={2}>
                    <Text fz={13} fw={500} c="#1D2129">
                      {customSkeletons.reduce((acc, s) => acc + s.turns.length * s.persona_ids.length, 0)}{" "}
                      conversations · {customSkeletons.length} custom{" "}
                      {customSkeletons.length === 1 ? "scenario" : "scenarios"}
                    </Text>
                    <Text fz={11} c="#86909C">
                      {customSkeletons.filter((s) => s.test_type === "functional").length} functional ·{" "}
                      {customSkeletons.filter((s) => s.test_type === "guardrail").length} guardrail
                    </Text>
                  </Stack>
                  <Badge color="green" variant="light" size="sm">
                    Custom upload
                  </Badge>
                </>
              ) : (
                <>
                  <Stack gap={2}>
                    <Text fz={13} fw={500} c="#1D2129">
                      {selectedAgent === "Track Remittance Status"
                        ? "4 conversations · SK-01 – SK-03"
                        : selectedAgent === "FAQ"
                          ? "2 conversations · SK-08 – SK-09"
                          : selectedAgent === "Guardrail"
                            ? "2 conversations · SK-12 – SK-13"
                            : "13 conversations · SK-01 – SK-13"}
                    </Text>
                    <Text fz={11} c="#86909C">
                      {selectedAgent === "Track Remittance Status"
                        ? "3 skeletons × up to 2 personas each"
                        : selectedAgent === "FAQ"
                          ? "2 skeletons × 1 persona each"
                          : selectedAgent === "Guardrail"
                            ? "2 guardrail test skeletons"
                            : "11 functional + 2 guardrail skeletons"}
                    </Text>
                  </Stack>
                  <Badge color="blue" variant="light" size="sm">
                    Fixed by skeleton set
                  </Badge>
                </>
              )}
            </Group>
          </Card>
        </Stack>

        {/* Metrics to Measure */}
        <Stack gap={12}>
          <Group gap={8} align="center">
            <Text fw={500} fz={14} c="#1D2129">
              Metrics to Measure
            </Text>
            <Text fz={11} c="#86909C">
              Leave empty to run all
            </Text>
          </Group>
          <Box
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(4, 1fr)",
              gap: 12,
            }}
          >
            {METRICS.map((metric) => (
              <SelectableCard
                key={metric.key}
                selected={selectedMetrics.includes(metric.key)}
                onClick={() => toggleMetric(metric.key)}
              >
                <Group gap={10} wrap="nowrap" align="flex-start">
                  <Image
                    src={MetricsCheckIcon}
                    alt="icon"
                    width={18}
                    height={18}
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text fw={500} fz={13} c="#1D2129">
                      {metric.label}
                    </Text>
                    <Text fw={400} fz={11} c="#86909C">
                      {metric.sublabel}
                    </Text>
                  </Stack>
                </Group>
              </SelectableCard>
            ))}
          </Box>
        </Stack>
      </Box>

      {/* ── Results View ── */}
      {view === "Results" && (
        <Stack gap={24}>
          {/* Run ID */}
          {runId && (
            <Group gap={8} align="center">
              <Text fz={12} c="#86909C">
                Run ID:
              </Text>
              <Text fz={12} fw={500} c="#1D2129" ff="monospace">
                {runId}
              </Text>
            </Group>
          )}

          {/* Error banner */}
          {runError && (
            <Card withBorder radius={10} px={16} py={14} style={{ borderColor: "#C92A2A", background: "#FFF5F5" }}>
              <Text fw={500} fz={14} c="#C92A2A">
                Evaluation failed: {runError}
              </Text>
            </Card>
          )}

          {/* Pipeline steps */}
          {(isRunning || completedSteps.size > 0) && !runError && (
            <Stack gap={12}>
              <Text fw={500} fz={14} c="#1D2129">
                Pipeline Progress
              </Text>

              {/* Step bubbles */}
              <Group gap={0} align="center">
                {EVAL_STEPS.map((step, i) => {
                  const done = completedSteps.has(step);
                  const active = progress.step === step && !done;
                  const bubbleColor = done ? "#2F9E44" : active ? "#1C7ED6" : "#E5E6EB";
                  const textColor = done || active ? "#fff" : "#86909C";
                  return (
                    <Group key={step} gap={0} align="center" wrap="nowrap">
                      <Stack align="center" gap={4}>
                        <Box
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: "50%",
                            background: bubbleColor,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {done ? (
                            <Text fz={14} c={textColor}>
                              ✓
                            </Text>
                          ) : (
                            <Text fz={12} fw={600} c={textColor}>
                              {i + 1}
                            </Text>
                          )}
                        </Box>
                        <Text fz={11} c={done ? "#2F9E44" : active ? "#1C7ED6" : "#86909C"}>
                          {STEP_LABELS[step]}
                        </Text>
                      </Stack>
                      {i < EVAL_STEPS.length - 1 && (
                        <Box
                          style={{
                            height: 2,
                            width: 60,
                            background: done ? "#2F9E44" : "#E5E6EB",
                            margin: "0 8px",
                            marginBottom: 20,
                          }}
                        />
                      )}
                    </Group>
                  );
                })}
              </Group>

              {/* Progress bar for active step */}
              {isRunning && progress.step && (
                <Stack gap={6}>
                  <Group justify="space-between">
                    <Text fz={12} c="#86909C">
                      {progress.message}
                    </Text>
                    {progress.total > 0 && (
                      <Text fz={12} c="#86909C">
                        {progress.current} / {progress.total}
                      </Text>
                    )}
                  </Group>
                  <Progress value={stepProgress} color="#1C7ED6" size="sm" radius="xl" animated={isRunning} />
                </Stack>
              )}
            </Stack>
          )}

          {/* No run started yet */}
          {!isRunning && !metrics && !runError && (
            <Stack align="center" gap={8} py={40}>
              <Text fz={16} c="#86909C">
                No evaluation running.
              </Text>
              <Text fz={13} c="#86909C">
                Go to Config and click Start Evaluation.
              </Text>
            </Stack>
          )}

          {/* Metrics results */}
          {metrics && (
            <Stack gap={16}>
              <Divider />
              <Text fw={600} fz={16} c="#1D2129">
                Results
              </Text>
              <Box
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
                  gap: 12,
                }}
              >
                {Object.entries(METRIC_DISPLAY).map(([key]) =>
                  metrics[key] ? <MetricCard key={key} metricKey={key} result={metrics[key]} /> : null
                )}
              </Box>
            </Stack>
          )}

          {/* Full report */}
          {summary && (
            <Stack gap={0}>
              <Divider />
              <Card withBorder={false} px={0} py={16}>
                <div className="eval-report">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{summary}</ReactMarkdown>
                </div>
              </Card>
            </Stack>
          )}
        </Stack>
      )}

      {/* ── History View ── */}
      {view === "History" && (
        <Stack gap={12}>
          {historyLoading && (
            <Text fz={14} c="#86909C">
              Loading history...
            </Text>
          )}
          {!historyLoading && runs.length === 0 && (
            <Stack align="center" gap={8} py={40}>
              <Text fz={16} c="#86909C">
                No past runs found.
              </Text>
            </Stack>
          )}
          {runs.map((run) => (
            <HistoryRow
              key={run.run_id}
              run={run}
              onClick={() => {
                setRunId(run.run_id);
                setMetrics(run.metrics);
                setSummary(null);
                setCompletedSteps(new Set(EVAL_STEPS));
                setRunError(null);
                setView("Results");
                fetchEvalSummary(run.run_id).then(setSummary);
              }}
            />
          ))}
        </Stack>
      )}

      {/* ── Footer Button ── */}
      <Button
        style={{ display: view === "Config" ? undefined : "none" }}
        pos="fixed"
        bottom="5%"
        right="2%"
        color="#011EE6"
        size="md"
        radius={8}
        loading={isRunning}
        onClick={startEvaluation}
      >
        Start Evaluation
      </Button>
    </Stack>
  );
}
