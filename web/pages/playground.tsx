import { useCallback, useEffect, useRef, useState } from "react";
import {
  Accordion,
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { SSE } from "sse.js";
import ReactMarkdown from "react-markdown";
import Image from "next/image";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import { DataListener } from "../components/livekit/DataListener";
import { TranscriptionListener } from "../components/livekit/TranscriptionListener";
import BotimAnswerLogo from "/public/botim-answer-logo.svg";
import ClockIcon from "/public/clock-stopwatch.svg";
import SendIcon from "/public/send-icon.svg";
import ChatIcon from "/public/chat-icon.svg";
import VoiceIcon from "/public/voice-only-icon.svg";

// ── Config ─────────────────────────────────────────────────────────────────────

const AGENT_URL = "/api/agent/chat/stream";
const MOCK_TICKET_ID = "t1";
const IS_ADMIN = true;

const SCENARIOS: Record<string, { label: string; userId: string; question: string }> = {
  "1": {
    label: "Scenario 1",
    userId: "100000079354",
    question: "Hi, I sent money to India a couple of days ago and I am wondering where it is.",
  },
  "2": {
    label: "Scenario 2",
    userId: "100000085002",
    question: "Hi there! I need to cancel a transfer I just made. I dont have the order number with me.",
  },
  "3": {
    label: "Scenario 3",
    userId: "100000083449",
    question: "I sent 800 AED to India two days ago and it is still not moving. What is happening?",
  },
};

// ── Types ──────────────────────────────────────────────────────────────────────

interface Message {
  id: number;
  role: "bot" | "user";
  time: string;
  text: string;
  streaming?: boolean;
}

interface TraceEntry {
  id: number;
  question: string;
  mermaidCode: string | null;
  domain: string | null;
  traceItems: TraceItem[];
}

interface TraceItem {
  name: string;
  duration?: string;
  badge?: string;
  badgeColor?: string;
  dotColor?: string;
  children?: TraceItem[];
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const DOT_COLORS = [
  "#F78000",
  "#4E6AFF",
  "#00C48C",
  "#F53F3F",
  "#A335EE",
  "#00B4D8",
  "#F9C00D",
  "#FF6B6B",
  "#43AA8B",
  "#E040FB",
];

function dotColorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return DOT_COLORS[hash % DOT_COLORS.length];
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
  const badge = output || undefined;
  const colonIdx = node.indexOf(":");

  if (colonIdx === -1) {
    return [
      ...items,
      {
        name: formatNodeName(node),
        duration,
        dotColor: dotColorFor(node),
        badge,
        badgeColor: badge ? "#FFF4EA" : undefined,
      },
    ];
  }

  const parentKey = node.slice(0, colonIdx);
  const childKey = node.slice(colonIdx + 1);
  const parentName = formatNodeName(parentKey);
  const parentIdx = items.findIndex((item) => item.name === parentName);

  const toolChildren: TraceItem[] | undefined = tools?.length
    ? tools.map((t) => ({ name: formatNodeName(t.tool), dotColor: dotColorFor(t.tool) }))
    : undefined;

  const childItem: TraceItem = {
    name: formatNodeName(childKey),
    duration,
    dotColor: dotColorFor(node),
    badge,
    badgeColor: badge ? "#FFF4EA" : undefined,
    ...(toolChildren ? { children: toolChildren } : {}),
  };

  if (parentIdx === -1) {
    return [...items, { name: parentName, dotColor: dotColorFor(parentKey), children: [childItem] }];
  }

  return items.map((item, idx) =>
    idx === parentIdx ? { ...item, children: [...(item.children ?? []), childItem] } : item
  );
}

function totalDurationMs(items: TraceItem[]): number {
  return items.reduce((sum, item) => {
    const ms = item.duration ? parseInt(item.duration, 10) : 0;
    return sum + ms + (item.children ? totalDurationMs(item.children) : 0);
  }, 0);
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

// ── Message text renderer ─────────────────────────────────────────────────────

function MessageText({ text, streaming }: { text: string; streaming?: boolean }) {
  if (!text && streaming) {
    return <Loader size="xs" type="dots" color="gray" />;
  }
  return (
    <Text size="sm" c="#1D2129" lh={1.45} component="div">
      <ReactMarkdown>{text + (streaming ? " ▋" : "")}</ReactMarkdown>
    </Text>
  );
}

// ── Mermaid diagram (browser-only, dynamic import) ───────────────────────────

function MermaidDiagram({ code }: { code: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!code || !containerRef.current) return;
    let cancelled = false;

    import("mermaid").then(({ default: mermaid }) => {
      if (cancelled) return;
      mermaid.initialize({ startOnLoad: false, theme: "neutral" });
      mermaid
        .render(`mermaid-${Date.now()}`, code)
        .then(({ svg }) => {
          if (!cancelled && containerRef.current) {
            containerRef.current.innerHTML = svg;
          }
        })
        .catch(console.error);
    });

    return () => {
      cancelled = true;
    };
  }, [code]);

  return <div ref={containerRef} style={{ width: "100%" }} />;
}

// ── Trace timeline row (recursive) ────────────────────────────────────────────

function TraceRow({ item, indent = 0 }: { item: TraceItem; indent?: number }) {
  const [expanded, setExpanded] = useState(true);
  const hasChildren = !!item.children?.length;
  const isContent = !item.dotColor && !item.duration && !item.badge && !hasChildren;

  if (isContent) {
    return (
      <Box pl={10 + indent * 14} pr={10} py={4} style={{ borderBottom: "1px solid #F2F3F5" }}>
        <Text
          size="xs"
          c="#86909C"
          style={{ background: "#F7F9FB", padding: "5px 8px", borderRadius: 4, wordBreak: "break-word" }}
        >
          {item.name}
        </Text>
      </Box>
    );
  }

  return (
    <>
      <Group
        justify="space-between"
        gap={6}
        wrap="nowrap"
        pl={10 + indent * 14}
        pr={10}
        py={4}
        onClick={hasChildren ? () => setExpanded((e) => !e) : undefined}
        style={{ cursor: hasChildren ? "pointer" : "default", borderBottom: "1px solid #F2F3F5" }}
      >
        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
          {item.dotColor && (
            <Box w={6} h={6} style={{ borderRadius: "50%", backgroundColor: item.dotColor, flexShrink: 0 }} />
          )}
          <Text size="xs" c="#4E5969" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {item.name}
          </Text>
          {item.badge && (
            <Badge size="xs" color="#FF9230" bg={item.badgeColor} variant="light" style={{ flexShrink: 0 }}>
              {item.badge}
            </Badge>
          )}
        </Group>
        {item.duration && (
          <Badge size="xs" color="gray" variant="light" style={{ flexShrink: 0 }}>
            <Group justify="center" gap={3}>
              <Image src={ClockIcon} alt="closk-icon" />
              <Text c="#4E5969" size="xs">
                {item.duration}
              </Text>
            </Group>
          </Badge>
        )}
      </Group>
      {hasChildren &&
        expanded &&
        item.children!.map((child, i) => <TraceRow key={i} item={child} indent={indent + 1} />)}
    </>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function PlaygroundPage() {
  const [sessionId, setSessionId] = useState(generateSessionId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [traceEntries, setTraceEntries] = useState<TraceEntry[]>([]);
  const [expandedEntry, setExpandedEntry] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [traceOpen, { toggle: toggleTrace }] = useDisclosure(true);
  const [traceView, setTraceView] = useState("Timeline");

  const [userId, setUserId] = useState(SCENARIOS["1"].userId);
  const [scenarioQuestion, setScenarioQuestion] = useState<string | null>(SCENARIOS["1"].question);

  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [livekitToken, setLivekitToken] = useState<string | null>(null);
  const [livekitUrl, setLivekitUrl] = useState("");

  const viewportRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<InstanceType<typeof SSE> | null>(null);
  const voiceTraceIdRef = useRef<number | null>(null);
  const voiceUserMsgIdRef = useRef<number | null>(null);
  const userUtteranceFinalizedRef = useRef(false);
  const lastVoiceUserTextRef = useRef<string>("🎤 Sesli sorgu");

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // DataListener'dan gelen parse edilmiş veriyi işle
  const handleDataEvent = useCallback((parsed: any) => {
    const type: string = parsed.event ?? "";

    // Trace eventleri geldiğinde botId yoksa oluştur (eventler transcription'dan önce gelebilir)
    const ensureBotId = (): number => {
      if (!voiceTraceIdRef.current) {
        voiceTraceIdRef.current = Date.now() + 1;
      }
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
      voiceTraceIdRef.current = null;
      voiceUserMsgIdRef.current = null;
      userUtteranceFinalizedRef.current = false;
    }
  }, []);

  // TranscriptionListener'dan gelen segmenti işle
  // isAgent: agent konuşması → bot mesajı; kullanıcı: Web Speech API yoksa user mesajı
  const handleTranscriptionSegment = useCallback((_id: string, text: string, isFinal: boolean, isAgent: boolean) => {
    if (isAgent) {
      if (!voiceTraceIdRef.current) voiceTraceIdRef.current = Date.now() + 1;
      const botId = voiceTraceIdRef.current;
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === botId);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], text };
          return updated;
        }
        return [...prev, { id: botId, role: "bot", time: formatTime(), text: text.trim(), streaming: true }];
      });
    } else {
      // Kullanıcı mesajı → voiceUserMsgIdRef kullan
      if (!voiceUserMsgIdRef.current || userUtteranceFinalizedRef.current) {
        voiceUserMsgIdRef.current = Date.now();
        // voiceTraceIdRef'e dokunmuyoruz: Q1'in agent response'ı end/done event'iyle doğal bitsin
        userUtteranceFinalizedRef.current = false;
      }
      const userId = voiceUserMsgIdRef.current!;

      if (isFinal) {
        lastVoiceUserTextRef.current = text;
        userUtteranceFinalizedRef.current = true;
      }

      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === userId);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], text };
          return updated;
        }
        return [...prev, { id: userId, role: "user", time: formatTime(), text: text.trim() }];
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
      if (!res.ok) throw new Error("Token alınamadı");
      const { token, url } = await res.json();

      // LiveKitRoom bileşeni bağlantıyı ve ses oynatmayı yönetir
      setLivekitUrl(url);
      setLivekitToken(token);
      setIsRecording(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Mikrofon bağlantısı başarısız";
      setMicError(msg);
    }
  };

  const handleNewSession = (scenarioKey?: string) => {
    sourceRef.current?.close();
    sourceRef.current = null;
    stopRecording();
    setIsStreaming(false);
    setSessionId(generateSessionId());
    setMessages([]);
    setTraceEntries([]);
    setExpandedEntry(null);
    setInput("");
    setScenarioQuestion(null);
    if (scenarioKey && SCENARIOS[scenarioKey]) {
      setUserId(SCENARIOS[scenarioKey].userId);
      setScenarioQuestion(SCENARIOS[scenarioKey].question);
    }
  };

  const doSend = (text: string, uid: string) => {
    if (!text || isStreaming) return;

    const userMsg: Message = { id: Date.now(), role: "user", time: formatTime(), text };
    const botId = Date.now() + 1;
    const botMsg: Message = { id: botId, role: "bot", time: formatTime(), text: "", streaming: true };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    setTraceEntries((prev) => [
      ...prev,
      { id: botId, question: text, mermaidCode: null, domain: null, traceItems: [] },
    ]);
    setExpandedEntry(String(botId));
    setIsStreaming(true);

    const source = new SSE(AGENT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      payload: JSON.stringify({
        user_input: text,
        user_id: uid,
        ticket_id: MOCK_TICKET_ID,
        is_admin: IS_ADMIN,
        session_id: sessionId,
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
                  { name: "Request Received", dotColor: dotColorFor("request_received"), children: [{ name: text }] },
                ],
              }
            : entry
        )
      );
    };

    source.addEventListener("token", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        const chunk: string = parsed.token ?? "";
        if (chunk) {
          setMessages((prev) => prev.map((m) => (m.id === botId ? { ...m, text: m.text + chunk } : m)));
        }
      } catch {}
    });

    source.addEventListener("domain", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.domain) {
          setTraceEntries((prev) =>
            prev.map((entry) => (entry.id === botId ? { ...entry, domain: parsed.domain } : entry))
          );
        }
      } catch {}
    });

    source.addEventListener("graph", (e: any) => {
      try {
        const parsed = JSON.parse(e.data ?? "{}");
        if (parsed.mermaid) {
          setTraceEntries((prev) =>
            prev.map((entry) => (entry.id === botId ? { ...entry, mermaidCode: parsed.mermaid } : entry))
          );
        }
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

    source.addEventListener("readystatechange", (e: any) => {
      if (e.readyState === 2) finishStreaming();
    });

    source.addEventListener("error", finishStreaming);
    source.stream();
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput("");
    setScenarioQuestion(null);
    doSend(text, userId);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <>
      {/* LiveKit room — görünmez, ses + event listener'ları yönetir */}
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

      <Stack gap={8} style={{ height: "calc(100dvh - 70px)", overflow: "hidden" }}>
        {/* ── Header ── */}
        <Group justify="space-between">
          <Group gap={12}>
            <Text fw={500} size="sm" c="#011EE6" pt={6} pb={6} style={{ borderBottom: "2px solid #011EE6" }}>
              Playground
            </Text>

            {/* New Session dropdown */}
            <Menu shadow="md" width={150}>
              <Menu.Target>
                <Button variant="subtle" size="xs" color="#4E5969" px={8}>
                  + New Session ▾
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {Object.entries(SCENARIOS).map(([key, s]) => (
                  <Menu.Item key={key} onClick={() => handleNewSession(key)}>
                    {s.label}
                  </Menu.Item>
                ))}
              </Menu.Dropdown>
            </Menu>
          </Group>

          <Button size="xs" variant={traceOpen ? "filled" : "light"} color="dark" onClick={toggleTrace}>
            • Trace
          </Button>
        </Group>

        {/* ── Content ── */}
        <Group align="stretch" gap={8} wrap="nowrap" style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* ── Chat panel ── */}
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
                        backgroundColor: msg.role === "bot" ? "#FFFFFF" : "#F0F2FF",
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

            {/* Dinleniyor göstergesi */}
            {isRecording && (
              <Box px="sm" py={6} style={{ borderTop: "1px solid #E5E6EB", background: "#FAFBFF" }}>
                <Group gap={6}>
                  <Loader size="xs" type="dots" color="blue" />
                  <Text size="xs" c="#86909C">
                    Dinleniyor…
                  </Text>
                </Group>
              </Box>
            )}

            {/* Input */}
            <Box p={8} style={{ borderTop: "1px solid #E5E6EB" }}>
              {scenarioQuestion && (
                <Group gap={6} mb={8} wrap="wrap">
                  <Badge
                    size="sm"
                    variant="light"
                    color="blue"
                    style={{ cursor: "pointer", maxWidth: "100%" }}
                    onClick={() => {
                      doSend(scenarioQuestion, userId);
                      setScenarioQuestion(null);
                    }}
                  >
                    {scenarioQuestion}
                  </Badge>
                </Group>
              )}
              {micError && (
                <Text size="xs" c="red" mb={6}>
                  {micError}
                </Text>
              )}
              <TextInput
                placeholder={isStreaming ? "Waiting for response…" : "Type message"}
                value={input}
                disabled={isStreaming}
                onChange={(e) => setInput(e.currentTarget.value)}
                onKeyDown={handleKeyDown}
                radius="16"
                rightSectionWidth={64}
                rightSection={
                  <Group gap={4} wrap="nowrap" pr={4}>
                    <ActionIcon
                      radius="xl"
                      color={isRecording ? "red" : "blue"}
                      variant={isRecording ? "filled" : "light"}
                      size="sm"
                      onClick={handleMicToggle}
                      title={isRecording ? "Mikrofonu durdur" : "Sesle konuş"}
                    >
                      <Image
                        src={VoiceIcon}
                        alt="mic-icon"
                        style={{ filter: isRecording ? "brightness(0) invert(1)" : undefined }}
                      />
                    </ActionIcon>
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
                        alt="send-icon"
                        style={{ filter: isStreaming || !input.trim() ? undefined : "brightness(0) invert(1)" }}
                      />
                    </ActionIcon>
                  </Group>
                }
              />
            </Box>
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
              {/* Header */}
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

              {/* Tüm sorular accordion */}
              <ScrollArea style={{ flex: 1, minHeight: 0 }} p={8}>
                {traceEntries.length === 0 ? (
                  <Text size="xs" c="#86909C" ta="center" mt="xl" px="md">
                    No question yet.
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
                              <Image src={ChatIcon} alt="chat-icon" style={{ flexShrink: 0 }} />
                              <Text
                                size="xs"
                                c="#1D2129"
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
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
                                  maxWidth: 160,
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
                                {entry.traceItems.map((item, i) => (
                                  <TraceRow key={i} item={item} />
                                ))}
                                <Group justify="flex-end" pr={10} py={6} style={{ borderTop: "1px solid #F2F3F5" }}>
                                  <Text size="xs" c="#86909C">
                                    Total: {(totalDurationMs(entry.traceItems) / 1000).toFixed(1)}s
                                  </Text>
                                </Group>
                              </>
                            ) : (
                              <Text size="xs" c="#86909C" ta="center" py="md" px="md">
                                No trace data yet.
                              </Text>
                            )
                          ) : entry.mermaidCode ? (
                            <MermaidDiagram code={entry.mermaidCode} />
                          ) : (
                            <Text size="xs" c="#86909C" ta="center" py="md" px="md">
                              A flowchart is not yet available.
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
