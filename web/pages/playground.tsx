import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/router";
import SaveAsScenarioModal from "../components/SaveAsScenarioModal";
import type { Scenario, ScenarioTurn } from "../lib/scenarios";

const SipPhone = dynamic(() => import("../components/SipPhone"), { ssr: false });
import {
  Accordion,
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  Drawer,
  Group,
  Loader,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { SSE } from "sse.js";
import ReactMarkdown from "react-markdown";
import Image from "next/image";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import { SCENARIO_CATALOG } from "../lib/scenarios";
import { DataListener } from "../components/livekit/DataListener";
import { TranscriptionListener } from "../components/livekit/TranscriptionListener";
import BotimAnswerLogo from "/public/botim-answer-logo.svg";
import ClockIcon from "/public/clock-stopwatch.svg";
import SendIcon from "/public/send-icon.svg";
import ChatIcon from "/public/chat-icon.svg";
import VoiceIcon from "/public/voice-only-icon.svg";

// ── Config ──────────────────────────────────────────────────────────────────
const AGENT_URL = process.env.NEXT_PUBLIC_API_URL + "/api/v1/chat/completions";
const MOCK_TICKET_ID = "t1";
const IS_ADMIN = true;

const SCENARIOS = {
  "1": {
    label: "Scenario 1 — Remittance Inquiry",
    userId: "100000079354",
    question: "Hi, I sent money to India a couple of days ago and I am wondering where it is.",
  },
  "2": {
    label: "Scenario 2 — Cancel Transfer (no ID)",
    userId: "100000085002",
    question: "Hi there! I need to cancel a transfer I just made. I dont have the order number with me.",
  },
  "3": {
    label: "Scenario 3 — Delayed Transfer",
    userId: "100000083449",
    question: "I sent 800 AED to India two days ago and it is still not moving. What is happening?",
  },
} as const;

const VERSIONS = [
  { value: "v1.0", label: "v1.0 (current)" },
  { value: "v0.9", label: "v0.9 (staging)" },
];

const FAILURE_REASONS = [
  { value: "misroute", label: "Misroute" },
  { value: "missing_data", label: "Missing Data" },
  { value: "tool_error", label: "Tool Error" },
  { value: "hallucination", label: "Hallucination" },
  { value: "timeout", label: "Timeout" },
  { value: "other", label: "Other" },
];

// ── Types ───────────────────────────────────────────────────────────────────
type Channel = "chat" | "voice" | "call" | "email";
type StepStatus = "success" | "retry" | "fallback" | "error";
type StepType = "router" | "agent" | "tool" | "llm" | "system";
type FailureReason = "misroute" | "missing_data" | "tool_error" | "hallucination" | "timeout" | "other";

interface Message {
  id: number;
  role: "bot" | "user";
  channel: Channel;
  time: string;
  text: string;
  streaming?: boolean;
  scripted?: boolean;
}

interface TraceItem {
  id: string;
  name: string;
  component: string;
  nodeType: StepType;
  status: StepStatus;
  duration?: string;
  durationMs?: number;
  output?: string;
  tools?: Array<{ tool: string; result?: string }>;
  loopIteration: number;
  badge?: string;
  badgeColor?: string;
  children?: TraceItem[];
}

interface TraceEntry {
  id: number;
  question: string;
  mermaidCode: string | null;
  domain: string | null;
  traceItems: TraceItem[];
}

interface Evaluation {
  userSuccess: boolean | null;
  failureReason: FailureReason | null;
  notes: string;
}

export interface SavedSession {
  id: string;
  channel: Channel;
  persona: string;
  agentVersion: string;
  scenarioId: string | null;
  startedAt: string;
  endedAt: string;
  messageCount: number;
  evaluation: Evaluation;
  metrics: { totalLatencyMs: number; stepCount: number; loopCount: number };
}

interface VoiceMetrics {
  callDurationMs: number | null;
  firstResponseMs: number | null;
  dropOffStep: string | null;
}

interface EmailHints {
  tone: "appropriate" | "off" | "unclear" | null;
  completeness: number | null;
  correctness: number | null;
}

// ── Color maps ──────────────────────────────────────────────────────────────
const STATUS_DOT: Record<StepStatus, string> = {
  success: "#22C55E",
  retry: "#F59E0B",
  fallback: "#3B82F6",
  error: "#EF4444",
};

const TYPE_CHIP: Record<StepType, { bg: string; color: string }> = {
  router: { bg: "#E0E7FF", color: "#4338CA" },
  agent: { bg: "#D1FAE5", color: "#065F46" },
  tool: { bg: "#FEF3C7", color: "#92400E" },
  llm: { bg: "#EDE9FE", color: "#5B21B6" },
  system: { bg: "#F3F4F6", color: "#374151" },
};

// ── Helpers ─────────────────────────────────────────────────────────────────
let _idSeq = 0;
function nextId(prefix: string) {
  return `${prefix}-${++_idSeq}-${Date.now()}`;
}

function inferType(node: string): StepType {
  const n = node.toLowerCase();
  if (n.includes("router")) return "router";
  if (n.includes("llm") || n.includes("gpt") || n.includes("claude") || n.includes("openai")) return "llm";
  if (n.includes("agent")) return "agent";
  if (n.includes("tool") || n.includes("search") || n.includes("fetch")) return "tool";
  return "system";
}

function formatNodeName(raw: string): string {
  return raw.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function addNodeEnd(
  items: TraceItem[],
  node: string,
  durationMs: number,
  output?: string,
  tools?: Array<{ tool: string; result?: string }>
): TraceItem[] {
  const duration = `${durationMs}MS`;
  const colonIdx = node.indexOf(":");

  if (colonIdx === -1) {
    const existing = items.filter((i) => i.component === node);
    return [
      ...items,
      {
        id: nextId(node),
        name: formatNodeName(node),
        component: node,
        nodeType: inferType(node),
        status: "success",
        duration,
        durationMs,
        output,
        tools: tools?.length ? tools : undefined,
        loopIteration: existing.length,
        badge: output || undefined,
        badgeColor: output ? "#FFF4EA" : undefined,
      },
    ];
  }

  const parentKey = node.slice(0, colonIdx);
  const childKey = node.slice(colonIdx + 1);
  const parentName = formatNodeName(parentKey);
  const parentIdx = items.findIndex((item) => item.name === parentName);

  const toolChildren: TraceItem[] | undefined = tools?.length
    ? tools.map((t) => ({
        id: nextId(t.tool),
        name: formatNodeName(t.tool),
        component: t.tool,
        nodeType: "tool" as StepType,
        status: "success" as StepStatus,
        loopIteration: 0,
      }))
    : undefined;

  const siblingCount =
    parentIdx >= 0 ? (items[parentIdx].children ?? []).filter((c) => c.component === childKey).length : 0;

  const childItem: TraceItem = {
    id: nextId(childKey),
    name: formatNodeName(childKey),
    component: childKey,
    nodeType: inferType(childKey),
    status: "success",
    duration,
    durationMs,
    output,
    tools: tools?.length ? tools : undefined,
    loopIteration: siblingCount,
    badge: output || undefined,
    badgeColor: output ? "#FFF4EA" : undefined,
    ...(toolChildren ? { children: toolChildren } : {}),
  };

  if (parentIdx === -1) {
    return [
      ...items,
      {
        id: nextId(parentKey),
        name: parentName,
        component: parentKey,
        nodeType: inferType(parentKey),
        status: "success",
        loopIteration: 0,
        children: [childItem],
      },
    ];
  }

  return items.map((item, idx) =>
    idx === parentIdx ? { ...item, children: [...(item.children ?? []), childItem] } : item
  );
}

function totalDurationMs(items: TraceItem[]): number {
  return items.reduce(
    (sum, item) => sum + (item.durationMs ?? 0) + (item.children ? totalDurationMs(item.children) : 0),
    0
  );
}

function computeMetrics(entries: TraceEntry[]) {
  let totalLatencyMs = 0,
    stepCount = 0,
    loopCount = 0;
  const walk = (items: TraceItem[]) => {
    for (const item of items) {
      if (item.durationMs) totalLatencyMs += item.durationMs;
      if (item.component !== "request_received") stepCount++;
      if (item.loopIteration > 0) loopCount = Math.max(loopCount, item.loopIteration);
      if (item.children) walk(item.children);
    }
  };
  entries.forEach((e) => walk(e.traceItems));
  return { totalLatencyMs, stepCount, loopCount };
}

function generateSessionId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function formatTime() {
  const d = new Date();
  const h = d.getHours() % 12 || 12;
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${m} ${d.getHours() >= 12 ? "PM" : "AM"}`;
}

function saveSession(s: SavedSession) {
  try {
    const prev: SavedSession[] = JSON.parse(localStorage.getItem("playground_sessions") ?? "[]");
    localStorage.setItem(
      "playground_sessions",
      JSON.stringify([s, ...prev.filter((x) => x.id !== s.id)].slice(0, 50))
    );
  } catch {}
}

// ── Sub-components ──────────────────────────────────────────────────────────

function MetricChip({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <Group gap={3} wrap="nowrap">
      <Text size="xs" c="#86909C" style={{ whiteSpace: "nowrap" }}>
        {label}
      </Text>
      <Text size="xs" fw={600} style={{ color: valueColor ?? "#1D2129", whiteSpace: "nowrap" }}>
        {value}
      </Text>
    </Group>
  );
}

function MetricsPanel({
  metrics,
  evaluation,
  channel,
  voiceMetrics,
  emailHints,
}: {
  metrics: { totalLatencyMs: number; stepCount: number; loopCount: number };
  evaluation: Evaluation;
  channel: Channel;
  voiceMetrics: VoiceMetrics;
  emailHints: EmailHints;
}) {
  const { userSuccess, failureReason } = evaluation;
  const hasMetrics = metrics.stepCount > 0;

  const evalBg = userSuccess === true ? "#EAFAEE" : userSuccess === false ? "#FFECEC" : "#F2F3F5";
  const evalColor = userSuccess === true ? "#30D158" : userSuccess === false ? "#FF4245" : "#86909C";
  const evalLabel = userSuccess === true ? "✓ PASS" : userSuccess === false ? "✗ FAIL" : "Unrated";

  return (
    <Box px={10} py={8} style={{ borderBottom: "1px solid #E5E6EB", background: "#fff", flexShrink: 0 }}>
      {/* Common row */}
      <Group gap={12} wrap="nowrap">
        <span
          style={{
            background: evalBg,
            color: evalColor,
            borderRadius: 4,
            padding: "2px 8px",
            fontSize: 12,
            fontWeight: 600,
            flexShrink: 0,
            lineHeight: "20px",
          }}
        >
          {evalLabel}
        </span>
        {hasMetrics && (
          <>
            <MetricChip label="Latency" value={`${(metrics.totalLatencyMs / 1000).toFixed(1)}s`} />
            <MetricChip label="Steps" value={String(metrics.stepCount)} />
            {metrics.loopCount > 0 && (
              <MetricChip label="Loops" value={String(metrics.loopCount)} valueColor="#F59E0B" />
            )}
          </>
        )}
        {userSuccess === false && failureReason && (
          <span
            style={{
              background: "#FFF4EA",
              color: "#FF9230",
              borderRadius: 4,
              padding: "2px 6px",
              fontSize: 11,
              fontWeight: 500,
              flexShrink: 0,
            }}
          >
            {failureReason}
          </span>
        )}
      </Group>

      {/* Voice card */}
      {(channel === "voice" || channel === "call") &&
        (voiceMetrics.callDurationMs != null || voiceMetrics.firstResponseMs != null || voiceMetrics.dropOffStep) && (
          <Box mt={6} px={8} py={6} style={{ background: "#F0F7FF", borderRadius: 6, border: "1px solid #B8D9FF" }}>
            <Group gap={14} wrap="nowrap">
              {voiceMetrics.callDurationMs != null && (
                <MetricChip label="Duration" value={`${(voiceMetrics.callDurationMs / 1000).toFixed(0)}s`} />
              )}
              {voiceMetrics.firstResponseMs != null && (
                <MetricChip label="First Response" value={`${voiceMetrics.firstResponseMs}ms`} />
              )}
              {voiceMetrics.dropOffStep && (
                <MetricChip label="Drop-off" value={voiceMetrics.dropOffStep} valueColor="#FF9230" />
              )}
            </Group>
          </Box>
        )}

      {/* Email hints card */}
      {channel === "email" &&
        (emailHints.tone !== null || emailHints.completeness !== null || emailHints.correctness !== null) && (
          <Box mt={6} px={8} py={6} style={{ background: "#FFF8F0", borderRadius: 6, border: "1px solid #FFD6A5" }}>
            <Group gap={14} wrap="nowrap">
              {emailHints.tone !== null && (
                <Group gap={4} wrap="nowrap">
                  <Text size="xs" c="#86909C">
                    Tone
                  </Text>
                  <span
                    style={{
                      background:
                        emailHints.tone === "appropriate"
                          ? "#EAFAEE"
                          : emailHints.tone === "off"
                            ? "#FFECEC"
                            : "#F2F3F5",
                      color:
                        emailHints.tone === "appropriate"
                          ? "#30D158"
                          : emailHints.tone === "off"
                            ? "#FF4245"
                            : "#86909C",
                      borderRadius: 4,
                      padding: "1px 6px",
                      fontSize: 11,
                      fontWeight: 500,
                    }}
                  >
                    {emailHints.tone}
                  </span>
                </Group>
              )}
              {emailHints.completeness !== null && (
                <MetricChip
                  label="Completeness"
                  value={`${Math.round(emailHints.completeness * 100)}%`}
                  valueColor={
                    emailHints.completeness >= 0.8
                      ? "#30D158"
                      : emailHints.completeness >= 0.5
                        ? "#FF9230"
                        : "#FF4245"
                  }
                />
              )}
              {emailHints.correctness !== null && (
                <MetricChip
                  label="Correctness"
                  value={`${Math.round(emailHints.correctness * 100)}%`}
                  valueColor={
                    emailHints.correctness >= 0.8 ? "#30D158" : emailHints.correctness >= 0.5 ? "#FF9230" : "#FF4245"
                  }
                />
              )}
            </Group>
          </Box>
        )}
    </Box>
  );
}

function MessageText({ text, streaming }: { text: string; streaming?: boolean }) {
  if (!text && streaming) return <Loader size="xs" type="dots" color="gray" />;
  return (
    <Text size="sm" c="#1D2129" lh={1.45} component="div">
      <ReactMarkdown>{text + (streaming ? " ▋" : "")}</ReactMarkdown>
    </Text>
  );
}

function MermaidDiagram({ code }: { code: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!code || !ref.current) return;
    let cancelled = false;
    import("mermaid").then(({ default: mermaid }) => {
      if (cancelled) return;
      mermaid.initialize({ startOnLoad: false, theme: "neutral" });
      mermaid
        .render(`mermaid-${Date.now()}`, code)
        .then(({ svg }) => {
          if (!cancelled && ref.current) ref.current.innerHTML = svg;
        })
        .catch(console.error);
    });
    return () => {
      cancelled = true;
    };
  }, [code]);
  return <div ref={ref} style={{ width: "100%" }} />;
}

function TypeChip({ type }: { type: StepType }) {
  const { bg, color } = TYPE_CHIP[type];
  return (
    <span
      style={{
        background: bg,
        color,
        borderRadius: 3,
        padding: "1px 5px",
        fontSize: 10,
        fontWeight: 600,
        lineHeight: "16px",
        flexShrink: 0,
      }}
    >
      {type}
    </span>
  );
}

function TraceRow({
  item,
  indent = 0,
  onSelect,
  selectedId,
}: {
  item: TraceItem;
  indent?: number;
  onSelect: (item: TraceItem) => void;
  selectedId: string | null;
}) {
  const [expanded, setExpanded] = useState(true);
  const hasChildren = !!item.children?.length;
  const isSelected = item.id === selectedId;

  return (
    <>
      <Group
        justify="space-between"
        gap={6}
        wrap="nowrap"
        pl={10 + indent * 14}
        pr={10}
        py={5}
        data-testid="trace-row"
        onClick={() => {
          if (hasChildren) setExpanded((e) => !e);
          onSelect(item);
        }}
        style={{
          cursor: "pointer",
          borderBottom: "1px solid #F2F3F5",
          borderLeft: isSelected ? "3px solid #1F4E79" : "3px solid transparent",
          background: isSelected ? "#F0F4FF" : undefined,
        }}
      >
        <Group gap={5} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
          <Box w={7} h={7} style={{ borderRadius: "50%", backgroundColor: STATUS_DOT[item.status], flexShrink: 0 }} />
          <Text size="xs" c="#4E5969" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {item.name}
          </Text>
          <TypeChip type={item.nodeType} />
          {item.loopIteration > 0 && (
            <Badge size="xs" color="orange" variant="light" style={{ flexShrink: 0 }}>
              loop {item.loopIteration}
            </Badge>
          )}
          {item.badge && (
            <Badge size="xs" color="#FF9230" bg={item.badgeColor} variant="light" style={{ flexShrink: 0 }}>
              {item.badge}
            </Badge>
          )}
        </Group>
        {item.duration && (
          <Badge size="xs" color="gray" variant="light" style={{ flexShrink: 0 }}>
            <Group justify="center" gap={3}>
              <Image src={ClockIcon} alt="" />
              <Text c="#4E5969" size="xs">
                {item.duration}
              </Text>
            </Group>
          </Badge>
        )}
      </Group>
      {hasChildren &&
        expanded &&
        item.children!.map((child) => (
          <TraceRow key={child.id} item={child} indent={indent + 1} onSelect={onSelect} selectedId={selectedId} />
        ))}
    </>
  );
}

function InsightDrawer({ item, opened, onClose }: { item: TraceItem | null; opened: boolean; onClose: () => void }) {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="md"
      title={
        item ? (
          <Text fw={600} size="sm" c="#1D2129">
            {item.name}
          </Text>
        ) : (
          "Step Detail"
        )
      }
      data-testid="insight-drawer"
    >
      {item && (
        <Stack gap={16} pt={4}>
          <Group gap={8}>
            <TypeChip type={item.nodeType} />
            <Badge
              size="sm"
              variant="light"
              color={item.status === "success" ? "green" : item.status === "error" ? "red" : "orange"}
            >
              {item.status}
            </Badge>
            {item.loopIteration > 0 && (
              <Badge size="sm" color="orange" variant="light">
                loop {item.loopIteration}
              </Badge>
            )}
          </Group>

          {item.durationMs != null && (
            <Box>
              <Text size="xs" c="#86909C" mb={4}>
                Latency
              </Text>
              <Text size="sm" fw={500}>
                {item.durationMs}ms
              </Text>
            </Box>
          )}

          {item.output && (
            <Box>
              <Text size="xs" c="#86909C" mb={6}>
                Output
              </Text>
              <Box p={10} style={{ background: "#F7F9FB", borderRadius: 6, border: "1px solid #E5E6EB" }}>
                <Text size="xs" style={{ wordBreak: "break-word", fontFamily: "monospace", color: "#1D2129" }}>
                  {item.output}
                </Text>
              </Box>
            </Box>
          )}

          {item.tools?.length ? (
            <Box>
              <Text size="xs" c="#86909C" mb={6}>
                Tools Called
              </Text>
              <Stack gap={6}>
                {item.tools.map((t, i) => (
                  <Box key={i} p={8} style={{ background: "#F7F9FB", borderRadius: 6, border: "1px solid #E5E6EB" }}>
                    <Text size="xs" fw={600} mb={4} style={{ color: "#92400E" }}>
                      {t.tool}
                    </Text>
                    {t.result && (
                      <Text size="xs" c="#4E5969" style={{ fontFamily: "monospace", wordBreak: "break-word" }}>
                        {t.result}
                      </Text>
                    )}
                  </Box>
                ))}
              </Stack>
            </Box>
          ) : null}
        </Stack>
      )}
    </Drawer>
  );
}

function EvaluationBar({ evaluation, onChange }: { evaluation: Evaluation; onChange: (e: Evaluation) => void }) {
  const { userSuccess, failureReason } = evaluation;
  return (
    <Box px={10} py={7} style={{ borderTop: "1px solid #E5E6EB", background: "#FAFBFF", flexShrink: 0 }}>
      <Group gap={8} align="center" wrap="nowrap">
        <Text size="xs" c="#86909C" style={{ flexShrink: 0 }}>
          Eval:
        </Text>
        <Button
          size="xs"
          variant={userSuccess === true ? "filled" : "light"}
          color={userSuccess === true ? "green" : "gray"}
          data-testid="eval-btn-pass"
          onClick={() =>
            onChange({ ...evaluation, userSuccess: userSuccess === true ? null : true, failureReason: null })
          }
        >
          {userSuccess === true ? "✓ PASS" : "PASS"}
        </Button>
        <Button
          size="xs"
          variant={userSuccess === false ? "filled" : "light"}
          color={userSuccess === false ? "red" : "gray"}
          onClick={() => onChange({ ...evaluation, userSuccess: userSuccess === false ? null : false })}
        >
          {userSuccess === false ? "✗ FAIL" : "FAIL"}
        </Button>
        {userSuccess === false && (
          <Select
            size="xs"
            placeholder="Reason…"
            data={FAILURE_REASONS}
            value={failureReason}
            onChange={(v) => onChange({ ...evaluation, failureReason: v as FailureReason | null })}
            style={{ width: 140 }}
          />
        )}
        {userSuccess !== null && (
          <Badge data-testid="eval-chip" size="sm" color={userSuccess ? "green" : "red"} variant="light">
            {userSuccess ? "PASS" : `FAIL${failureReason ? ` · ${failureReason}` : ""}`}
          </Badge>
        )}
      </Group>
    </Box>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function PlaygroundPage() {
  const router = useRouter();
  const [channel, setChannel] = useState<Channel>("chat");
  const [persona] = useState("neutral");
  const [agentVersion, setAgentVersion] = useState("v1.0");
  const [scenarioKey, setScenarioKey] = useState<keyof typeof SCENARIOS>("1");
  const [userId, setUserId] = useState<string>(SCENARIOS["1"].userId);
  const [scenarioQuestion, setScenarioQuestion] = useState<string | null>(SCENARIOS["1"].question);

  const [sessionId, setSessionId] = useState(generateSessionId);
  const sessionStartRef = useRef(new Date().toISOString());
  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [traceEntries, setTraceEntries] = useState<TraceEntry[]>([]);
  const [expandedEntry, setExpandedEntry] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [traceOpen, { toggle: toggleTrace }] = useDisclosure(true);
  const [traceView, setTraceView] = useState("Timeline");

  const [selectedStep, setSelectedStep] = useState<TraceItem | null>(null);
  const [drawerOpen, { open: openDrawer, close: closeDrawer }] = useDisclosure(false);
  const [evaluation, setEvaluation] = useState<Evaluation>({ userSuccess: null, failureReason: null, notes: "" });
  const [saveAsScenarioOpen, { open: openSaveAsScenario, close: closeSaveAsScenario }] = useDisclosure(false);

  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [livekitToken, setLivekitToken] = useState<string | null>(null);
  const [livekitUrl, setLivekitUrl] = useState("");

  const viewportRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<InstanceType<typeof SSE> | null>(null);
  const voiceTraceIdRef = useRef<number | null>(null);
  const voiceUserMsgIdRef = useRef<number | null>(null);
  const userUtteranceFinalizedRef = useRef(false);
  const lastVoiceUserTextRef = useRef<string>("🎤 Voice query");
  const callStartMsRef = useRef<number | null>(null);
  // true after user utterance forwarded to doSend; cleared when agent responds
  const sipAgentConsumedRef = useRef(false);
  const userSpeechEndMsRef = useRef<number | null>(null);
  const firstResponseRecordedRef = useRef(false);
  const scriptedQueueRef = useRef<ScenarioTurn[]>([]);
  const scriptedIndexRef = useRef(0);
  const lastStreamErroredRef = useRef(false);
  const wasStreamingRef = useRef(false);

  const [voiceMetrics, setVoiceMetrics] = useState<VoiceMetrics>({
    callDurationMs: null,
    firstResponseMs: null,
    dropOffStep: null,
  });

  const metrics = computeMetrics(traceEntries);

  const emailHints = useMemo<EmailHints>(() => {
    if (channel !== "email") return { tone: null, completeness: null, correctness: null };
    const lastBotMsg = [...messages].reverse().find((m) => m.role === "bot");
    if (!lastBotMsg?.text) return { tone: null, completeness: null, correctness: null };
    const text = lastBotMsg.text.toLowerCase();
    const negatives = ["sorry", "apologize", "unfortunately", "cannot", "unable", "don't", "can't"];
    const negCount = negatives.filter((w) => text.includes(w)).length;
    const tone: EmailHints["tone"] = negCount >= 2 ? "off" : "appropriate";
    const hint = SCENARIO_CATALOG[scenarioKey]?.successHint;
    const correctness = hint ? (text.includes(hint.toLowerCase()) ? 1.0 : 0.2) : null;
    const completeness = correctness;
    return { tone, completeness, correctness };
  }, [channel, messages, scenarioKey]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const handleStepSelect = (item: TraceItem) => {
    setSelectedStep(item);
    openDrawer();
  };

  const handleDataEvent = useCallback((parsed: any) => {
    const type: string = parsed.event ?? "";
    const ensureBotId = (): number => {
      if (!voiceTraceIdRef.current) voiceTraceIdRef.current = Date.now() + 1;
      return voiceTraceIdRef.current;
    };
    if (type === "graph") {
      if (!parsed.mermaid) return;
      const botId = ensureBotId();
      setTraceEntries((prev) => {
        const base = prev.some((e) => e.id === botId)
          ? prev
          : [
              ...prev,
              { id: botId, question: lastVoiceUserTextRef.current, mermaidCode: null, domain: null, traceItems: [] },
            ];
        return base.map((e) => (e.id === botId ? { ...e, mermaidCode: parsed.mermaid } : e));
      });
    } else if (type === "domain") {
      if (!parsed.domain) return;
      const botId = ensureBotId();
      setTraceEntries((prev) => {
        const base = prev.some((e) => e.id === botId)
          ? prev
          : [
              ...prev,
              { id: botId, question: lastVoiceUserTextRef.current, mermaidCode: null, domain: null, traceItems: [] },
            ];
        return base.map((e) => (e.id === botId ? { ...e, domain: parsed.domain } : e));
      });
    } else if (type === "node_end") {
      if (!parsed.node) return;
      const botId = ensureBotId();
      setTraceEntries((prev) => {
        const base = prev.some((e) => e.id === botId)
          ? prev
          : [
              ...prev,
              { id: botId, question: lastVoiceUserTextRef.current, mermaidCode: null, domain: null, traceItems: [] },
            ];
        return base.map((e) =>
          e.id === botId
            ? {
                ...e,
                traceItems: addNodeEnd(
                  e.traceItems,
                  parsed.node,
                  parsed.duration_ms ?? 0,
                  parsed.output,
                  parsed.tools
                ),
              }
            : e
        );
      });
    } else if (type === "end" || type === "done") {
      if (!voiceTraceIdRef.current) return;
      const botId = voiceTraceIdRef.current;
      setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m)));
      if (parsed.domain)
        setTraceEntries((prev) => prev.map((e) => (e.id === botId ? { ...e, domain: parsed.domain } : e)));
      voiceTraceIdRef.current = null;
      voiceUserMsgIdRef.current = null;
      userUtteranceFinalizedRef.current = false;
    }
  }, []);

  const handleTranscriptionSegment = useCallback((_id: string, text: string, isFinal: boolean, isAgent: boolean) => {
    if (isAgent) {
      // Track first response time after user finished speaking
      if (!firstResponseRecordedRef.current && userSpeechEndMsRef.current) {
        const firstResponseMs = Date.now() - userSpeechEndMsRef.current;
        firstResponseRecordedRef.current = true;
        setVoiceMetrics((prev) => ({ ...prev, firstResponseMs }));
      }
      if (!voiceTraceIdRef.current) voiceTraceIdRef.current = Date.now() + 1;
      const botId = voiceTraceIdRef.current;
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === botId);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], text };
          return updated;
        }
        return [
          ...prev,
          { id: botId, role: "bot", channel: "voice", time: formatTime(), text: text.trim(), streaming: true },
        ];
      });
    } else {
      if (!voiceUserMsgIdRef.current || userUtteranceFinalizedRef.current) {
        voiceUserMsgIdRef.current = Date.now();
        userUtteranceFinalizedRef.current = false;
      }
      const uid = voiceUserMsgIdRef.current!;
      if (isFinal) {
        lastVoiceUserTextRef.current = text;
        userUtteranceFinalizedRef.current = true;
        userSpeechEndMsRef.current = Date.now();
        firstResponseRecordedRef.current = false;
      }
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === uid);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], text };
          return updated;
        }
        return [...prev, { id: uid, role: "user", channel: "voice", time: formatTime(), text: text.trim() }];
      });
    }
  }, []);

  const stopRecording = () => {
    if (voiceTraceIdRef.current) {
      const botId = voiceTraceIdRef.current;
      setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m)));
      voiceTraceIdRef.current = null;
    }
    voiceUserMsgIdRef.current = null;
    userUtteranceFinalizedRef.current = false;
    // Compute call duration and drop-off from last trace step
    const callDurationMs = callStartMsRef.current ? Date.now() - callStartMsRef.current : null;
    callStartMsRef.current = null;
    userSpeechEndMsRef.current = null;
    firstResponseRecordedRef.current = false;
    setVoiceMetrics((prev) => {
      const lastEntries = traceEntries;
      const lastEntry = lastEntries[lastEntries.length - 1];
      const lastItems = lastEntry?.traceItems ?? [];
      const lastStep = lastItems[lastItems.length - 1];
      return {
        ...prev,
        callDurationMs,
        dropOffStep: lastStep ? lastStep.name : prev.dropOffStep,
      };
    });
    setLivekitToken(null);
    setIsRecording(false);
    setMicError(null);
  };

  const handleMicToggle = async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    setMicError(null);
    try {
      const params = new URLSearchParams({ userId, sessionId, ticketId: MOCK_TICKET_ID });
      const res = await fetch(`/api/livekit/token?${params}`);
      if (!res.ok) throw new Error("Token unavailable");
      const data = await res.json();
      const token = data.participantToken as string;
      const url = ((data.serverUrl as string) ?? "").replace(/^http:/, "ws:").replace(/^https:/, "wss:");
      setLivekitUrl(url);
      setLivekitToken(token);
      callStartMsRef.current = Date.now();
      setVoiceMetrics({ callDurationMs: null, firstResponseMs: null, dropOffStep: null });
      setIsRecording(true);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Microphone connection failed");
    }
  };

  const persistSession = (msgs: Message[], entries: TraceEntry[], eval_: Evaluation) => {
    const m = computeMetrics(entries);
    saveSession({
      id: sessionId,
      channel,
      persona,
      agentVersion,
      scenarioId: scenarioKey,
      startedAt: sessionStartRef.current,
      endedAt: new Date().toISOString(),
      messageCount: msgs.length,
      evaluation: eval_,
      metrics: m,
    });
  };

  const handleNewSession = (key?: keyof typeof SCENARIOS) => {
    if (messages.length > 0) persistSession(messages, traceEntries, evaluation);
    sourceRef.current?.close();
    sourceRef.current = null;
    stopRecording();
    setIsStreaming(false);
    const newId = generateSessionId();
    setSessionId(newId);
    sessionStartRef.current = new Date().toISOString();
    setMessages([]);
    setTraceEntries([]);
    setExpandedEntry(null);
    setInput("");
    setEmailSubject("");
    setEmailBody("");
    setEvaluation({ userSuccess: null, failureReason: null, notes: "" });
    setVoiceMetrics({ callDurationMs: null, firstResponseMs: null, dropOffStep: null });
    setSelectedStep(null);
    abortScriptedReplay();
    if (key && SCENARIOS[key]) {
      setScenarioKey(key);
      setUserId(SCENARIOS[key].userId);
      setScenarioQuestion(SCENARIOS[key].question);
    } else {
      setScenarioQuestion(null);
    }
  };

  const doSend = (text: string, uid: string, ch: Channel = "chat", scripted = false) => {
    if (!text || isStreaming) return;
    const userMsg: Message = { id: Date.now(), role: "user", channel: ch, time: formatTime(), text, scripted };
    const botId = Date.now() + 1;
    const botMsg: Message = { id: botId, role: "bot", channel: ch, time: formatTime(), text: "", streaming: true };
    setMessages((prev) => [...prev, userMsg, botMsg]);
    setTraceEntries((prev) => [
      ...prev,
      { id: botId, question: text, mermaidCode: null, domain: null, traceItems: [] },
    ]);
    setExpandedEntry(String(botId));
    setIsStreaming(true);

    const fullHistory = [...messages, userMsg].map((m) => ({
      role: m.role === "bot" ? "assistant" : "user",
      content: m.text,
    }));

    const source = new SSE(AGENT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      payload: JSON.stringify({
        model: "botim-ai",
        messages: fullHistory,
        stream: true,
        user_id: uid,
        ticket_id: MOCK_TICKET_ID,
        is_admin: IS_ADMIN,
        session_id: sessionId,
        input_channel: ch,
      }),
      start: false,
    });
    sourceRef.current = source;

    const finishStreaming = () => {
      setIsStreaming(false);
      setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, streaming: false } : m)));
      sourceRef.current = null;
    };

    source.onopen = () => {
      setTraceEntries((prev) =>
        prev.map((entry) =>
          entry.id === botId
            ? {
                ...entry,
                traceItems: [
                  {
                    id: `req-${botId}`,
                    name: "Request Received",
                    component: "request_received",
                    nodeType: "system",
                    status: "success",
                    loopIteration: 0,
                  },
                ],
              }
            : entry
        )
      );
    };

    source.addEventListener("token", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.token)
          setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, text: m.text + parsed.token } : m)));
      } catch {}
    });

    source.addEventListener("domain", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.domain)
          setTraceEntries((prev) =>
            prev.map((entry) => (entry.id === botId ? { ...entry, domain: parsed.domain } : entry))
          );
      } catch {}
    });

    source.addEventListener("graph", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.mermaid)
          setTraceEntries((prev) =>
            prev.map((entry) => (entry.id === botId ? { ...entry, mermaidCode: parsed.mermaid } : entry))
          );
      } catch {}
    });

    source.addEventListener("node_end", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.node) {
          setTraceEntries((prev) =>
            prev.map((entry) =>
              entry.id === botId
                ? {
                    ...entry,
                    traceItems: addNodeEnd(
                      entry.traceItems,
                      parsed.node,
                      parsed.duration_ms ?? 0,
                      parsed.output,
                      parsed.tools
                    ),
                  }
                : entry
            )
          );
        }
      } catch {}
    });

    source.addEventListener("done", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.domain)
          setTraceEntries((prev) =>
            prev.map((entry) => (entry.id === botId ? { ...entry, domain: parsed.domain } : entry))
          );
      } catch {}
      finishStreaming();
    });
    source.addEventListener("readystatechange", (e: any) => {
      if (e.readyState === 2) finishStreaming();
    });
    source.addEventListener("error", () => {
      lastStreamErroredRef.current = true;
      finishStreaming();
    });
    source.stream();
  };

  // ── Scripted-turn auto-replay (PRD §7) ────────────────────────────────────
  useEffect(() => {
    if (isStreaming) {
      wasStreamingRef.current = true;
      return;
    }
    if (!wasStreamingRef.current) return;
    wasStreamingRef.current = false;

    // Agent errored — abort scripted replay
    if (lastStreamErroredRef.current) {
      scriptedQueueRef.current = [];
      scriptedIndexRef.current = 0;
      lastStreamErroredRef.current = false;
      return;
    }

    if (scriptedIndexRef.current >= scriptedQueueRef.current.length) return;

    const turn = scriptedQueueRef.current[scriptedIndexRef.current];
    scriptedIndexRef.current += 1;
    const delay = turn.waitFor === "ms" && turn.delayMs ? turn.delayMs : 250;

    const timer = setTimeout(() => {
      const effectiveCh: Channel = channel === "call" ? "chat" : channel;
      if (turn.text && (effectiveCh === "chat" || effectiveCh === "voice")) {
        doSend(turn.text, userId, effectiveCh, true);
      } else if (turn.email && effectiveCh === "email") {
        const formatted = `[Email] Subject: ${turn.email.subject}\n\n${turn.email.body}`;
        doSend(formatted, userId, "email", true);
      }
      // dtmf is voice-only and not implemented in v1; skipped silently
    }, delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStreaming]);

  const abortScriptedReplay = () => {
    scriptedQueueRef.current = [];
    scriptedIndexRef.current = 0;
  };

  const handleSipCallStart = () => {
    setVoiceMetrics({ callDurationMs: null, firstResponseMs: null, dropOffStep: null });
  };

  const handleSipCallEnd = (durationMs: number) => {
    setVoiceMetrics((prev) => ({ ...prev, callDurationMs: durationMs }));
  };

  const handleSipTranscript = (role: "user" | "agent", text: string) => {
    if (role === "user") {
      // Forward to agent API — same path as Chat, gives identical Timeline / Flow.
      sipAgentConsumedRef.current = true;
      doSend(text, userId, "call");
    } else {
      // Unsolicited agent messages (welcome greeting, farewell) arrive before the
      // user has spoken, so sipAgentConsumedRef is false — show them directly.
      // Regular per-turn responses are already shown by doSend's streaming bot
      // message, so we skip them (sipAgentConsumedRef is true).
      if (!sipAgentConsumedRef.current) {
        setMessages((prev) => [
          ...prev,
          { id: Date.now() + Math.random(), role: "bot", channel: "call", time: formatTime(), text } as Message,
        ]);
      }
      sipAgentConsumedRef.current = false;
    }
  };

  const handleSavedAsScenario = (scenario: Scenario, action: "view" | "run") => {
    if (action === "view") {
      router.push(`/scenarios?highlight=${encodeURIComponent(scenario.id)}`);
      return;
    }
    // "run" — reset session, load scripted queue, and replay the new scenario
    if (messages.length > 0) persistSession(messages, traceEntries, evaluation);
    sourceRef.current?.close();
    sourceRef.current = null;
    stopRecording();
    setIsStreaming(false);
    const newId = generateSessionId();
    setSessionId(newId);
    sessionStartRef.current = new Date().toISOString();
    setMessages([]);
    setTraceEntries([]);
    setExpandedEntry(null);
    setInput("");
    setEmailSubject("");
    setEmailBody("");
    setEvaluation({ userSuccess: null, failureReason: null, notes: "" });
    setVoiceMetrics({ callDurationMs: null, firstResponseMs: null, dropOffStep: null });
    setSelectedStep(null);

    // Load scripted turns into queue (replays after each agent_done)
    scriptedQueueRef.current = scenario.scriptedTurns ?? [];
    scriptedIndexRef.current = 0;
    lastStreamErroredRef.current = false;
    wasStreamingRef.current = false;

    // Send the scenario's initialInput automatically (chat-only for v1)
    if (scenario.channel === "chat" || scenario.channel === "any") {
      setTimeout(() => doSend(scenario.initialInput, scenario.userId, "chat"), 50);
    } else {
      setScenarioQuestion(scenario.initialInput);
    }
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput("");
    setScenarioQuestion(null);
    abortScriptedReplay();
    doSend(text, userId, "chat");
  };

  const handleSendEmail = () => {
    if (!emailBody.trim() || isStreaming) return;
    const formatted = `[Email] Subject: ${emailSubject.trim() || "(no subject)"}\n\n${emailBody.trim()}`;
    setEmailSubject("");
    setEmailBody("");
    abortScriptedReplay();
    doSend(formatted, userId, "email");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleScenarioChange = (key: string) => {
    if (key === "blank") {
      handleNewSession();
      return;
    }
    const k = key as keyof typeof SCENARIOS;
    if (!SCENARIOS[k]) return;
    handleNewSession(k);
  };

  return (
    <>
      {livekitToken && (
        <LiveKitRoom
          token={livekitToken}
          serverUrl={livekitUrl}
          connect
          audio
          onDisconnected={stopRecording}
          style={{ display: "none" }}
        >
          <RoomAudioRenderer />
          <DataListener onData={handleDataEvent} />
          <TranscriptionListener onSegment={handleTranscriptionSegment} />
        </LiveKitRoom>
      )}

      <InsightDrawer item={selectedStep} opened={drawerOpen} onClose={closeDrawer} />

      <SaveAsScenarioModal
        opened={saveAsScenarioOpen}
        onClose={closeSaveAsScenario}
        messages={messages.map((m) => ({ role: m.role, channel: m.channel, text: m.text }))}
        channel={channel}
        sourceSessionId={sessionId}
        userId={userId}
        existingCategories={Array.from(
          new Set([
            ...Object.values(SCENARIO_CATALOG).map((s) => s.category),
            ...(typeof window !== "undefined"
              ? (() => {
                  try {
                    const raw = localStorage.getItem("playground_custom_scenarios");
                    return raw ? (JSON.parse(raw) as Scenario[]).map((s) => s.category) : [];
                  } catch {
                    return [];
                  }
                })()
              : []),
          ])
        )}
        baseScenarioName={SCENARIO_CATALOG[scenarioKey]?.name}
        onSaved={handleSavedAsScenario}
      />

      <Stack gap={8} style={{ height: "calc(100dvh - 70px)", overflow: "hidden" }}>
        {/* ── Toolbar ── */}
        <Group justify="space-between" gap={8} wrap="nowrap">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <Tabs
              value={channel}
              onChange={(v) => !isStreaming && setChannel(v as Channel)}
              style={{ flexShrink: 0 }}
            >
              <Tabs.List style={{ borderBottom: "none", gap: 2 }}>
                <Tabs.Tab value="chat" style={{ fontSize: 12, padding: "5px 10px" }}>
                  Chat
                </Tabs.Tab>
                <Tabs.Tab value="voice" style={{ fontSize: 12, padding: "5px 10px" }}>
                  Voice
                </Tabs.Tab>
                <Tabs.Tab value="call" style={{ fontSize: 12, padding: "5px 10px" }}>
                  Call
                </Tabs.Tab>
                <Tabs.Tab value="email" style={{ fontSize: 12, padding: "5px 10px" }}>
                  Email
                </Tabs.Tab>
              </Tabs.List>
            </Tabs>
          </Group>

          <Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
            <Select
              size="xs"
              placeholder="Scenario"
              data={[
                { value: "blank", label: "— Blank session —" },
                ...Object.entries(SCENARIOS).map(([k, s]) => ({ value: k, label: s.label })),
              ]}
              value={scenarioKey}
              onChange={(v) => v && handleScenarioChange(v)}
              style={{ width: 250 }}
              comboboxProps={{ width: "auto" }}
            />
            <Select
              size="xs"
              data={VERSIONS}
              value={agentVersion}
              onChange={(v) => v && setAgentVersion(v)}
              style={{ width: 130 }}
            />
            <Button
              size="xs"
              variant="light"
              color="dark"
              onClick={openSaveAsScenario}
              disabled={messages.filter((m) => m.role === "user").length === 0 || isStreaming}
            >
              Save as Scenario
            </Button>
            <Button size="xs" variant={traceOpen ? "filled" : "light"} color="dark" onClick={toggleTrace}>
              • Trace
            </Button>
          </Group>
        </Group>

        {/* ── Main content ── */}
        <Group align="stretch" gap={8} wrap="nowrap" style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* ── Left: chat/voice/email pane ── */}
          <Stack
            gap={0}
            style={{
              flex: 6,
              minWidth: 0,
              minHeight: 0,
              border: "1px solid #E5E6EB",
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            {/* Messages */}
            <ScrollArea style={{ flex: 1, minHeight: 0 }} viewportRef={viewportRef}>
              <Stack gap={14} p={10}>
                {messages.length === 0 && (
                  <Text size="sm" c="#86909C" ta="center" mt="xl">
                    Start a conversation…
                  </Text>
                )}
                {messages.map((msg) => (
                  <Stack key={msg.id} gap={4} align={msg.role === "user" ? "flex-end" : "flex-start"}>
                    <Group gap={6} justify={msg.role === "user" ? "flex-end" : "flex-start"}>
                      {msg.role === "bot" && (
                        <Image
                          src={BotimAnswerLogo}
                          alt=""
                          width={22}
                          height={22}
                          style={{ flexShrink: 0, marginTop: 2 }}
                        />
                      )}
                      <Text size="xs" fw={500} c="#1D2129">
                        {msg.role === "bot" ? "Botim AI" : "You"}
                      </Text>
                      <Text size="xs" c="#86909C">
                        {msg.time}
                      </Text>
                      {msg.channel !== "chat" && (
                        <Badge size="xs" variant="light" color={msg.channel === "voice" ? "green" : "orange"}>
                          {msg.channel}
                        </Badge>
                      )}
                      {msg.scripted && (
                        <Badge size="xs" variant="light" color="violet">
                          Scripted
                        </Badge>
                      )}
                      {msg.role === "user" && (
                        <Avatar size={22} radius="xl" bg="#E5E6EB" c="#4E5969" fw={700} fz="xs">
                          U
                        </Avatar>
                      )}
                    </Group>
                    <Box
                      maw="75%"
                      ml={msg.role === "bot" ? 28 : 0}
                      mr={msg.role === "user" ? 28 : 0}
                      px={10}
                      style={{
                        backgroundColor:
                          msg.role === "bot" ? "#FFFFFF" : msg.channel === "email" ? "#FFF4EA" : "#F0F2FF",
                        border: "1px solid #E5E6EB",
                        borderRadius: msg.role === "bot" ? "2px 10px 10px 10px" : "10px 2px 10px 10px",
                      }}
                    >
                      <MessageText text={msg.text} streaming={msg.streaming} />
                    </Box>
                  </Stack>
                ))}
              </Stack>
            </ScrollArea>

            {/* Evaluation bar */}
            <EvaluationBar evaluation={evaluation} onChange={setEvaluation} />

            {/* Channel-specific input */}
            {channel === "chat" && (
              <Box p={8} style={{ borderTop: "1px solid #E5E6EB" }}>
                {scenarioQuestion && (
                  <Group gap={6} mb={8} wrap="wrap">
                    <Badge
                      size="sm"
                      variant="light"
                      color="blue"
                      style={{ cursor: "pointer", maxWidth: "100%" }}
                      onClick={() => {
                        doSend(scenarioQuestion, userId, "chat");
                        setScenarioQuestion(null);
                      }}
                    >
                      {scenarioQuestion}
                    </Badge>
                  </Group>
                )}
                <TextInput
                  placeholder={isStreaming ? "Waiting for response…" : "Type message"}
                  value={input}
                  disabled={isStreaming}
                  onChange={(e) => setInput(e.currentTarget.value)}
                  onKeyDown={handleKeyDown}
                  radius="16"
                  rightSectionWidth={40}
                  rightSection={
                    <ActionIcon
                      radius="xl"
                      color="blue"
                      variant="filled"
                      size="sm"
                      onClick={handleSend}
                      disabled={isStreaming || !input.trim()}
                    >
                      <Image
                        src={SendIcon}
                        alt="send"
                        style={{ filter: isStreaming || !input.trim() ? undefined : "brightness(0) invert(1)" }}
                      />
                    </ActionIcon>
                  }
                />
              </Box>
            )}

            {channel === "voice" && (
              <Box p={12} style={{ borderTop: "1px solid #E5E6EB" }}>
                {micError && (
                  <Text size="xs" c="red" mb={6}>
                    {micError}
                  </Text>
                )}
                {isRecording && (
                  <Group gap={6} mb={8}>
                    <Loader size="xs" type="dots" color="blue" />
                    <Text size="xs" c="#86909C">
                      Listening…
                    </Text>
                  </Group>
                )}
                <Group justify="center">
                  <Button
                    radius="xl"
                    color={isRecording ? "red" : "blue"}
                    variant={isRecording ? "filled" : "light"}
                    leftSection={
                      <Image
                        src={VoiceIcon}
                        alt="mic"
                        style={{ filter: isRecording ? "brightness(0) invert(1)" : undefined }}
                      />
                    }
                    onClick={handleMicToggle}
                  >
                    {isRecording ? "Stop Voice Session" : "Start Voice Session"}
                  </Button>
                </Group>
              </Box>
            )}

            {/* SipPhone stays mounted to avoid WS reconnect on tab switch */}
            <Box p={12} style={{ borderTop: "1px solid #E5E6EB", display: channel === "call" ? undefined : "none" }}>
              <SipPhone
                onCallStart={handleSipCallStart}
                onCallEnd={handleSipCallEnd}
                onTranscript={handleSipTranscript}
                sessionId={sessionId}
              />
            </Box>

            {channel === "email" && (
              <Stack gap={8} p={10} style={{ borderTop: "1px solid #E5E6EB", flexShrink: 0 }}>
                <TextInput
                  size="xs"
                  placeholder="Subject…"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.currentTarget.value)}
                  disabled={isStreaming}
                />
                <Textarea
                  size="xs"
                  placeholder="Compose email body…"
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.currentTarget.value)}
                  disabled={isStreaming}
                  autosize
                  minRows={3}
                  maxRows={5}
                />
                <Group justify="flex-end">
                  <Button
                    size="xs"
                    style={{ background: "#1c1c1c", color: "#fff" }}
                    disabled={isStreaming || !emailBody.trim()}
                    onClick={handleSendEmail}
                  >
                    Send Email
                  </Button>
                </Group>
              </Stack>
            )}
          </Stack>

          {/* ── Trace panel ── */}
          {traceOpen && (
            <Stack
              gap={0}
              bg="#F7F8FA"
              style={{
                flex: 4,
                minWidth: 0,
                minHeight: 0,
                border: "1px solid #E5E6EB",
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              {/* MetricsPanel */}
              <MetricsPanel
                metrics={metrics}
                evaluation={evaluation}
                channel={channel}
                voiceMetrics={voiceMetrics}
                emailHints={emailHints}
              />

              {/* Header: session ID + view toggle */}
              <Group
                justify="space-between"
                px={10}
                py={6}
                style={{ borderBottom: "1px solid #E5E6EB", flexShrink: 0 }}
              >
                <Text
                  size="xs"
                  c="#86909C"
                  suppressHydrationWarning
                  style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}
                >
                  Session {sessionId}
                </Text>
                <SegmentedControl
                  size="xs"
                  value={traceView}
                  onChange={setTraceView}
                  data={["Timeline", "Flow"]}
                  color="#1C1C1C"
                  style={{ flexShrink: 0 }}
                />
              </Group>

              {/* Accordion */}
              <ScrollArea style={{ flex: 1, minHeight: 0 }} p={8}>
                {traceEntries.length === 0 ? (
                  <Text size="xs" c="#86909C" ta="center" mt="xl" px="md">
                    No traces yet.
                  </Text>
                ) : (
                  <Accordion
                    value={expandedEntry}
                    onChange={setExpandedEntry}
                    chevronPosition="left"
                    bg="#FFFFFF"
                    styles={{
                      item: { borderBottom: "1px solid #F2F3F5" },
                      control: { paddingInlineStart: 10, paddingInlineEnd: 14, paddingBlock: 6 },
                      panel: { padding: 0 },
                      chevron: { width: 12, height: 12 },
                      root: { borderRadius: 8 },
                    }}
                  >
                    {traceEntries.map((entry) => (
                      <Accordion.Item key={entry.id} value={String(entry.id)}>
                        <Accordion.Control>
                          <Group justify="space-between" gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                            <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                              <Image src={ChatIcon} alt="" style={{ flexShrink: 0 }} />
                              <Text
                                size="xs"
                                c="#1D2129"
                                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                              >
                                {entry.question}
                              </Text>
                            </Group>
                            {entry.domain && (
                              <Badge
                                size="xs"
                                color="teal"
                                variant="light"
                                style={{
                                  flexShrink: 0,
                                  maxWidth: 140,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {entry.domain}
                              </Badge>
                            )}
                          </Group>
                        </Accordion.Control>
                        <Accordion.Panel>
                          {traceView === "Timeline" ? (
                            entry.traceItems.length > 0 ? (
                              <>
                                {entry.traceItems.map((item) => (
                                  <TraceRow
                                    key={item.id}
                                    item={item}
                                    onSelect={handleStepSelect}
                                    selectedId={selectedStep?.id ?? null}
                                  />
                                ))}
                                <Group justify="flex-end" pr={10} py={6} style={{ borderTop: "1px solid #F2F3F5" }}>
                                  <Text size="xs" c="#86909C">
                                    Total: {(totalDurationMs(entry.traceItems) / 1000).toFixed(1)}s
                                  </Text>
                                </Group>
                              </>
                            ) : (
                              <Text size="xs" c="#86909C" ta="center" py="md">
                                No trace data yet.
                              </Text>
                            )
                          ) : entry.mermaidCode ? (
                            <MermaidDiagram code={entry.mermaidCode} />
                          ) : (
                            <Text size="xs" c="#86909C" ta="center" py="md">
                              Flow not available.
                            </Text>
                          )}
                        </Accordion.Panel>
                      </Accordion.Item>
                    ))}
                  </Accordion>
                )}
              </ScrollArea>
            </Stack>
          )}
        </Group>
      </Stack>
    </>
  );
}
