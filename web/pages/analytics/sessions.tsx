import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Divider,
  Drawer,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import Image from "next/image";
import ReactMarkdown from "react-markdown";
import BotimAnswerLogo from "/public/botim-answer-logo.svg";
import SessionPlaybackIcon from "/public/session-playback-icon.svg";

// ─── Types ────────────────────────────────────────────────────────────────────

interface SessionStatusItem {
  session_id: string;
  status: "active" | "passive";
  last_activity: string | null;
}

interface SessionStatusResponse {
  checked_at: string;
  total: number;
  active_count: number;
  passive_count: number;
  sessions: SessionStatusItem[];
}

interface Session {
  session_id: string;
  message_count: number;
  title: string;
  last_domain: string;
}

interface SessionMessage {
  type: "user" | "agent" | "tool";
  content: string;
  timestamp?: string;
  blocked?: boolean;
  domain?: string;
  intent?: string | null;
}

interface SessionDetail {
  session_id: string;
  messages: SessionMessage[];
}

// ─── Tool content parser ──────────────────────────────────────────────────────

function parseToolContent(raw: string): Record<string, unknown> | null {
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const result = JSON.parse(s);
      if (result !== null && typeof result === "object") return result as Record<string, unknown>;
      return null;
    } catch {
      return null;
    }
  };

  return (
    tryParse(raw) ??
    tryParse(
      raw
        .replace(/'/g, '"')
        .replace(/\bNone\b/g, "null")
        .replace(/\bTrue\b/g, "true")
        .replace(/\bFalse\b/g, "false")
    )
  );
}

// ─── Tool call card ───────────────────────────────────────────────────────────

function ToolValue({ val }: { val: unknown }) {
  if (val === null || val === undefined) {
    return (
      <Text size="xs" c="#86909C" style={{ fontFamily: "monospace" }}>
        —
      </Text>
    );
  }

  if (typeof val !== "object") {
    const str = String(val);
    const display = /^\d{4}-\d{2}-\d{2}T/.test(str)
      ? (() => {
          try {
            return new Date(str).toLocaleString();
          } catch {
            return str;
          }
        })()
      : str;
    return (
      <Text size="xs" c="#1D2129" fw={500} style={{ fontFamily: "monospace", wordBreak: "break-all" }}>
        {display}
      </Text>
    );
  }

  // Array of primitives → comma joined
  if (Array.isArray(val) && val.every((i) => i === null || typeof i !== "object")) {
    return (
      <Text size="xs" c="#1D2129" fw={500} style={{ fontFamily: "monospace", wordBreak: "break-all" }}>
        {(val as unknown[]).map(String).join(", ")}
      </Text>
    );
  }

  // Array of objects → each item in its own mini-card
  if (Array.isArray(val)) {
    return (
      <Stack gap={6} style={{ width: "100%" }}>
        {(val as unknown[]).map((item, idx) => (
          <Box
            key={idx}
            p="8px 10px"
            style={{ backgroundColor: "#FFF7EE", borderRadius: 6, border: "1px solid #FFD9A8" }}
          >
            {item !== null && typeof item === "object" && !Array.isArray(item) ? (
              <ObjectRows obj={item as Record<string, unknown>} />
            ) : (
              <Text size="xs" c="#1D2129" fw={500} style={{ fontFamily: "monospace" }}>
                {String(item)}
              </Text>
            )}
          </Box>
        ))}
      </Stack>
    );
  }

  // Nested single object → compact JSON
  return (
    <Box p={6} style={{ backgroundColor: "#F7F9FB", borderRadius: 4 }}>
      <Text size="xs" c="#4E5969" style={{ fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
        {JSON.stringify(val, null, 2)}
      </Text>
    </Box>
  );
}

function ObjectRows({ obj }: { obj: Record<string, unknown> }) {
  return (
    <Stack gap={6}>
      {Object.entries(obj).map(([key, val]) => (
        <Group key={key} gap={0} align="flex-start" wrap="nowrap">
          <Text size="xs" c="#86909C" style={{ width: 150, flexShrink: 0, textTransform: "capitalize" }}>
            {key.replace(/_/g, " ")}
          </Text>
          <Box flex={1} style={{ minWidth: 0 }}>
            <ToolValue val={val} />
          </Box>
        </Group>
      ))}
    </Stack>
  );
}

function ToolCallCard({ msg }: { msg: SessionMessage }) {
  const parsed = parseToolContent(msg.content ?? "");

  return (
    <Group justify="center">
      <Box
        style={{
          border: "1px dashed #F78000",
          borderRadius: 8,
          backgroundColor: "#FFFBF5",
          padding: "10px 14px",
          width: "82%",
        }}
      >
        <Group justify="space-between" mb={parsed ? 8 : 0}>
          <Group gap={6}>
            <Box w={8} h={8} style={{ borderRadius: 2, backgroundColor: "#F78000", flexShrink: 0 }} />
            <Text size="xs" fw={600} c="#F78000">
              Tool Result
            </Text>
          </Group>
          <Group gap={8}>
            {msg.domain && (
              <Badge size="xs" color="orange" variant="light">
                {msg.domain}
              </Badge>
            )}
            {msg.timestamp && (
              <Text size="xs" c="#86909C">
                {new Date(msg.timestamp).toLocaleTimeString()}
              </Text>
            )}
          </Group>
        </Group>

        {parsed !== null ? (
          <ObjectRows obj={parsed} />
        ) : (
          <Box p={8} style={{ backgroundColor: "#F7F9FB", borderRadius: 6 }}>
            <Text size="xs" c="#4E5969" style={{ fontFamily: "monospace", wordBreak: "break-all" }}>
              {msg.content}
            </Text>
          </Box>
        )}
      </Box>
    </Group>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function SessionsPage() {
  const [userId, setUserId] = useState("");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [drawerOpened, { open: openDrawer, close: closeDrawer }] = useDisclosure(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const [statusData, setStatusData] = useState<SessionStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const statusIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const res = await fetch("/api/v1/sessions/status");
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      setStatusData(await res.json());
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : "Failed to load status");
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    statusIntervalRef.current = setInterval(fetchStatus, 30_000);
    return () => {
      if (statusIntervalRef.current) clearInterval(statusIntervalRef.current);
    };
  }, [fetchStatus]);

  const fetchSessions = useCallback(async (uid: string) => {
    if (!uid.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/sessions/list?user_id=${encodeURIComponent(uid)}`);
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      const data = await res.json();
      setSessions(Array.isArray(data) ? data : (data.sessions ?? []));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load sessions");
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const startPolling = useCallback(
    (uid: string) => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = setInterval(() => fetchSessions(uid), 30_000);
    },
    [fetchSessions]
  );

  const handleLoad = () => {
    fetchSessions(userId);
    startPolling(userId);
  };

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  // Scroll to bottom when conversation loads
  useEffect(() => {
    const el = viewportRef.current;
    if (el && sessionDetail) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [sessionDetail]);

  const handleViewSession = async (session: Session) => {
    setSelectedSession(session);
    setSessionDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    openDrawer();
    try {
      const res = await fetch(
        `/api/v1/sessions/detail?session_id=${encodeURIComponent(session.session_id)}&user_id=${encodeURIComponent(userId)}`
      );
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      const data = await res.json();
      setSessionDetail(data);
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : "Failed to load session details");
    } finally {
      setDetailLoading(false);
    }
  };

  // ─── Derived stats ────────────────────────────────────────────────────────

  const totalMessages = sessions.reduce((sum, s) => sum + (s.message_count ?? 0), 0);

  return (
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Text fw={400} fz={14} c="#4E5969">
          Analytics
        </Text>
        <Text fw={500} fz={14} c="#1D2129">
          Sessions
        </Text>
      </Breadcrumbs>
      <Divider />

      {/* ── Header ── */}
      <Group justify="space-between" wrap="wrap" gap={12}>
        <Stack gap={0}>
          <Text fw={600} fz={24} c="#1D2129">
            Sessions
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Monitor active sessions and replay conversation history
          </Text>
        </Stack>
        <Group gap={8}>
          <TextInput
            placeholder="User ID"
            value={userId}
            onChange={(e) => setUserId(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && userId.trim()) handleLoad();
            }}
            w={220}
            styles={{ input: { fontFamily: "monospace" } }}
          />
          <Button onClick={handleLoad} disabled={!userId.trim()} loading={loading}>
            Load Sessions
          </Button>
        </Group>
      </Group>

      {/* ── Live Session Status ── */}
      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Group justify="space-between">
            <Stack gap={2}>
              <Text c="#1D2129" fw={600}>
                Live Session Status
              </Text>
              <Text c="#86909C" size="xs">
                Last 20 sessions · auto-refreshes every 30 seconds
              </Text>
            </Stack>
            <Group gap={8}>
              {statusLoading && <Loader size="xs" />}
              {statusData && (
                <Text size="xs" c="#86909C">
                  Checked {new Date(statusData.checked_at).toLocaleTimeString()}
                </Text>
              )}
            </Group>
          </Group>
        </Card.Section>

        <Card.Section p={20}>
          {statusError && (
            <Text c="red" size="sm" mb={8}>
              {statusError}
            </Text>
          )}

          {statusData && (
            <>
              <Group grow mb={16}>
                {[
                  { label: "Active", value: statusData.active_count, color: "teal" },
                  { label: "Passive", value: statusData.passive_count, color: "gray" },
                  { label: "Total", value: statusData.total, color: "blue" },
                ].map((card) => (
                  <Box
                    key={card.label}
                    p="12px 16px"
                    style={{ border: "1px solid #E5E6EB", borderRadius: 8, textAlign: "center" }}
                  >
                    <Text size="xs" c="#86909C" mb={4}>
                      {card.label}
                    </Text>
                    <Text fz={20} fw={700} c={`var(--mantine-color-${card.color}-6)`}>
                      {card.value}
                    </Text>
                  </Box>
                ))}
              </Group>

              <ScrollArea h={260}>
                <Table striped highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Session ID</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th>Last Activity</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {[...statusData.sessions]
                      .sort((a, b) => (a.status === b.status ? 0 : a.status === "active" ? -1 : 1))
                      .map((s) => (
                        <Table.Tr key={s.session_id}>
                          <Table.Td>
                            <Text size="xs" style={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                              {s.session_id}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Badge size="sm" color={s.status === "active" ? "teal" : "gray"} variant="light">
                              {s.status}
                            </Badge>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="#86909C">
                              {s.last_activity ? new Date(s.last_activity).toLocaleString() : "—"}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}

          {!statusLoading && !statusError && !statusData && (
            <Text c="#86909C" size="sm" ta="center" py="xl">
              Loading status…
            </Text>
          )}
        </Card.Section>
      </Card>

      {/* ── Summary cards ── */}
      {sessions.length > 0 && (
        <Group grow>
          {[
            { label: "Total Sessions", value: sessions.length.toLocaleString() },
            { label: "Total Messages", value: totalMessages.toLocaleString() },
          ].map((card) => (
            <Card key={card.label} bg="linear-gradient(242.79deg, #F0F2FF 0%, #FFFFFF 53.3%)" withBorder>
              <Card.Section p={20}>
                <Stack gap={8}>
                  <Text c="#86909C" size="sm">
                    {card.label}
                  </Text>
                  <Text fz={24} fw={600} c="#1D2129">
                    {card.value}
                  </Text>
                </Stack>
              </Card.Section>
            </Card>
          ))}
        </Group>
      )}

      {/* ── Sessions table ── */}
      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Group justify="space-between">
            <Stack gap={2}>
              <Text c="#1D2129" fw={600}>
                Active Sessions
              </Text>
              <Text c="#86909C" size="xs">
                Auto-refreshes every 30 seconds
              </Text>
            </Stack>
            {loading && <Loader size="xs" />}
          </Group>
        </Card.Section>
        <Card.Section p={20}>
          {error && (
            <Text c="red" size="sm" mb={8}>
              {error}
            </Text>
          )}
          {!loading && !error && sessions.length === 0 && (
            <Text c="#86909C" size="sm" ta="center" py="xl">
              {userId.trim()
                ? "No sessions found for this user."
                : 'Enter a User ID and click "Load Sessions" to begin.'}
            </Text>
          )}
          {sessions.length > 0 && (
            <ScrollArea h={350}>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Title</Table.Th>
                    <Table.Th>Session ID</Table.Th>
                    <Table.Th>Agent</Table.Th>
                    <Table.Th>Messages</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {sessions.map((session) => (
                    <Table.Tr key={session.session_id}>
                      <Table.Td>
                        <Text
                          size="xs"
                          c="#1D2129"
                          style={{ fontFamily: "monospace", wordBreak: "break-all", maxWidth: 300 }}
                        >
                          {session.title}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text
                          size="xs"
                          c="#1D2129"
                          style={{ fontFamily: "monospace", wordBreak: "break-all", maxWidth: 300 }}
                        >
                          {session.session_id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="#1D2129" fw={500}>
                          {session.last_domain ?? "Unknown"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="#1D2129" fw={500}>
                          {session.message_count ?? 0}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Button
                          size="xs"
                          variant="light"
                          color="#86909C"
                          onClick={() => handleViewSession(session)}
                          bg="transparent"
                          leftSection={<Image src={SessionPlaybackIcon} alt="session-playback-icon" />}
                        >
                          Playback
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </Card.Section>
      </Card>

      {/* ── Session Playback Drawer ── */}
      <Drawer
        opened={drawerOpened}
        onClose={closeDrawer}
        title={
          <Stack gap={2}>
            <Text fw={600} size="sm" c="#1D2129">
              Session Playback
            </Text>
            {selectedSession && (
              <Group>
                <Text size="xs" c="#86909C" style={{ fontFamily: "monospace" }}>
                  {selectedSession.session_id}
                </Text>
                <Badge variant="light">{selectedSession.last_domain}</Badge>
              </Group>
            )}
          </Stack>
        }
        position="right"
        size="xl"
        padding="md"
      >
        {detailLoading && (
          <Group justify="center" py="xl">
            <Loader size="md" />
          </Group>
        )}

        {!detailLoading && detailError && (
          <Text c="red" size="sm" ta="center" py="xl">
            {detailError}
          </Text>
        )}

        {!detailLoading && sessionDetail && (
          <>
            {/* ── Stats bar ── */}
            {selectedSession && (
              <Group mb={16} gap={24}>
                <Text size="xs" fw={600} c="#1D2129">
                  {selectedSession.title ?? "Unknown"}
                </Text>
                <Group gap={6}>
                  <Text size="xs" c="#86909C">
                    Messages
                  </Text>
                  <Text size="xs" fw={600} c="#1D2129">
                    {selectedSession.message_count ?? 0}
                  </Text>
                </Group>
              </Group>
            )}

            {/* ── Conversation ── */}
            <ScrollArea style={{ height: "calc(100vh - 160px)" }} viewportRef={viewportRef} offsetScrollbars>
              <Stack gap={20} pr={4}>
                {sessionDetail.messages.length === 0 && (
                  <Text c="#86909C" size="sm" ta="center" py="xl">
                    No messages in this session.
                  </Text>
                )}
                {sessionDetail.messages.map((msg, i) => {
                  if (!msg.content) return null;
                  if (msg.type === "tool") return <ToolCallCard key={i} msg={msg} />;
                  const isUser = msg.type === "user";
                  return (
                    <Stack key={i} gap={6} align={isUser ? "flex-end" : "flex-start"}>
                      <Group gap={6} justify={isUser ? "flex-end" : "flex-start"}>
                        {!isUser && <Image src={BotimAnswerLogo} alt="" width={22} height={22} />}
                        <Text size="xs" fw={500} c="#1D2129">
                          {isUser ? "User" : "Agent"}
                        </Text>
                        {msg.timestamp && (
                          <Text size="xs" c="#86909C">
                            {new Date(msg.timestamp).toLocaleTimeString()}
                          </Text>
                        )}
                        {msg.blocked && (
                          <Badge size="xs" color="red" variant="light">
                            Blocked
                          </Badge>
                        )}
                      </Group>
                      <Box
                        maw="82%"
                        px="sm"
                        py="xs"
                        style={{
                          backgroundColor: isUser ? "#F0F2FF" : "#FFFFFF",
                          border: "1px solid #E5E6EB",
                          borderRadius: isUser ? "12px 2px 12px 12px" : "2px 12px 12px 12px",
                        }}
                      >
                        <Text size="sm" c="#1D2129" lh={1.6} component="div">
                          <ReactMarkdown>{msg.content}</ReactMarkdown>
                        </Text>
                      </Box>
                    </Stack>
                  );
                })}
              </Stack>
            </ScrollArea>
          </>
        )}
      </Drawer>
    </Stack>
  );
}
