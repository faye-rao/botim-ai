import {
  ActionIcon,
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  CopyButton,
  Divider,
  Drawer,
  Group,
  Pagination,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import Image from "next/image";
import { GetServerSideProps } from "next";
import { useRouter } from "next/router";
import { useState } from "react";
import SearchIcon from "/public/search.svg";
import { langfuseFetch } from "../../lib/langfuse";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ConversationMessage {
  type: "human" | "ai";
  content: string;
}

interface TraceRow {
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

interface TracesProps {
  traces: TraceRow[];
  totalItems: number;
  page: number;
  totalPages: number;
  limit: number;
  // active server-side filter values (echoed back from SSR)
  activeUserId: string;
  activeFromDate: string;
  activeToDate: string;
  // option lists derived from loaded data
  statusOptions: string[];
  domainOptions: string[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function channelFromTags(tags: string[]): string {
  for (const tag of tags) {
    const t = tag.toLowerCase();
    if (t.includes("voice")) return "voice";
    if (t.includes("call")) return "call";
    if (t.includes("chat")) return "chat";
  }
  return "chat";
}

const CHANNEL_LABELS: Record<string, string> = {
  voice: "Voice",
  call: "600 Call",
  chat: "Chat",
};

const CHANNEL_COLORS: Record<string, string> = {
  voice: "cyan",
  call: "indigo",
  chat: "blue",
};

const DOMAIN_COLORS: Record<string, string> = {
  remittance: "teal",
  general: "violet",
  faq: "orange",
  unknown: "gray",
};

function domainColor(d: string): string {
  return DOMAIN_COLORS[d.toLowerCase()] ?? "grape";
}

function statusColor(s: string): string {
  if (s === "error") return "red";
  if (s === "blocked") return "orange";
  if (s === "passed") return "green";
  return "gray";
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge color={statusColor(status)} variant="light" size="sm" tt="capitalize">
      {status}
    </Badge>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

// ─── Drawer detail ────────────────────────────────────────────────────────────

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Group justify="space-between" align="flex-start" wrap="nowrap">
      <Text fz={12} c="#86909C" w={110} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Box style={{ flex: 1, minWidth: 0 }}>{children}</Box>
    </Group>
  );
}

function ConversationView({ messages }: { messages: ConversationMessage[] }) {
  if (!messages.length) return <Text fz={13} c="#86909C">No messages.</Text>;
  return (
    <ScrollArea h={320} offsetScrollbars>
      <Stack gap={8} pr={8}>
        {messages.map((msg, i) => {
          const isHuman = msg.type === "human";
          return (
            <Box key={i} style={{ display: "flex", justifyContent: isHuman ? "flex-end" : "flex-start" }}>
              <Box
                p="8px 12px"
                style={{
                  maxWidth: "85%",
                  borderRadius: isHuman ? "12px 12px 2px 12px" : "12px 12px 12px 2px",
                  background: isHuman ? "#EEF2FF" : "#F7F9FB",
                  border: `1px solid ${isHuman ? "#C5CAE9" : "#E5E6EB"}`,
                  fontSize: 13,
                  color: "#1D2129",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  lineHeight: 1.6,
                }}
              >
                <Text fz={10} fw={600} c={isHuman ? "#4E6AFF" : "#86909C"} mb={2}>
                  {isHuman ? "User" : "AI"}
                </Text>
                {msg.content}
              </Box>
            </Box>
          );
        })}
      </Stack>
    </ScrollArea>
  );
}

function TraceDrawer({
  trace,
  onClose,
}: {
  trace: TraceRow | null;
  onClose: () => void;
}) {
  return (
    <Drawer
      opened={!!trace}
      onClose={onClose}
      position="right"
      size="lg"
      title={
        <Text fw={600} fz={16} c="#1D2129">
          Trace Details
        </Text>
      }
      padding="lg"
    >
      {trace && (
        <ScrollArea h="calc(100vh - 80px)" offsetScrollbars>
          <Stack gap={20}>
            {/* ── Identity ── */}
            <Stack gap={8}>
              <Text fz={11} fw={700} tt="uppercase" c="#86909C">Identity</Text>
              <Divider />
              <DetailRow label="Trace ID">
                <Group gap={6} wrap="nowrap">
                  <Text fz={12} c="#4E5969" style={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                    {trace.id}
                  </Text>
                  <CopyButton value={trace.id} timeout={1500}>
                    {({ copied, copy }) => (
                      <Tooltip label={copied ? "Copied!" : "Copy"} withArrow>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color={copied ? "teal" : "gray"}
                          onClick={copy}
                          style={{ flexShrink: 0 }}
                        >
                          {copied ? "✓" : "Copy"}
                        </Button>
                      </Tooltip>
                    )}
                  </CopyButton>
                </Group>
              </DetailRow>
              <DetailRow label="Created">
                <Text fz={13} c="#1D2129">{formatDate(trace.timestamp)}</Text>
              </DetailRow>
              {trace.userId && (
                <DetailRow label="User ID">
                  <Text fz={13} c="#1D2129">{trace.userId}</Text>
                </DetailRow>
              )}
              {trace.sessionId && (
                <DetailRow label="Session ID">
                  <Text fz={13} c="#1D2129" style={{ wordBreak: "break-all" }}>
                    {trace.sessionId}
                  </Text>
                </DetailRow>
              )}
            </Stack>

            {/* ── Metrics ── */}
            <Stack gap={8}>
              <Text fz={11} fw={700} tt="uppercase" c="#86909C">Metrics</Text>
              <Divider />
              <DetailRow label="Status">
                <StatusBadge status={trace.status} />
              </DetailRow>
              <DetailRow label="Channel">
                <Badge color={CHANNEL_COLORS[trace.channel] ?? "blue"} variant="light" size="sm">
                  {CHANNEL_LABELS[trace.channel] ?? trace.channel}
                </Badge>
              </DetailRow>
              <DetailRow label="Domain">
                {trace.domain && trace.domain !== "unknown" ? (
                  <Badge color={domainColor(trace.domain)} variant="light" size="sm" tt="capitalize">
                    {trace.domain}
                  </Badge>
                ) : (
                  <Text fz={13} c="#86909C">—</Text>
                )}
              </DetailRow>
              <DetailRow label="Latency">
                <Text fz={13} c="#1D2129">
                  {trace.latencyMs > 0 ? `${trace.latencyMs.toLocaleString()} ms` : "—"}
                </Text>
              </DetailRow>
              <DetailRow label="Cost">
                <Text fz={13} c="#1D2129">
                  {trace.totalCost > 0 ? `$${trace.totalCost.toFixed(6)}` : "—"}
                </Text>
              </DetailRow>
              <DetailRow label="Tools used">
                {trace.toolNames.length > 0 ? (
                  <Group gap={4}>
                    {trace.toolNames.map((t) => (
                      <Badge key={t} color="gray" variant="light" size="xs">{t}</Badge>
                    ))}
                  </Group>
                ) : (
                  <Text fz={13} c="#86909C">None</Text>
                )}
              </DetailRow>
            </Stack>

            {/* ── Conversation ── */}
            <Stack gap={8}>
              <Text fz={11} fw={700} tt="uppercase" c="#86909C">Conversation</Text>
              <Divider />
              <ConversationView messages={trace.conversation} />
            </Stack>

            {/* ── Error (conditional) ── */}
            {trace.errorMessage && (
              <Stack gap={8}>
                <Text fz={11} fw={700} tt="uppercase" c="red">Error</Text>
                <Divider color="red" />
                <Box
                  p={12}
                  style={{
                    background: "#FFF1F1",
                    borderRadius: 8,
                    border: "1px solid #FFCDD2",
                    fontSize: 13,
                    color: "#C62828",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {trace.errorMessage}
                </Box>
              </Stack>
            )}

            {/* ── Guardrail (conditional) ── */}
            {trace.guardrailResult && (
              <Stack gap={8}>
                <Text fz={11} fw={700} tt="uppercase" c="orange">Guardrail</Text>
                <Divider color="orange" />
                <Box
                  p={12}
                  style={{
                    background: "#FFF8F0",
                    borderRadius: 8,
                    border: "1px solid #FFE0B2",
                    fontSize: 13,
                    color: "#E65100",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {trace.guardrailResult}
                </Box>
              </Stack>
            )}

            {/* ── Open in Langfuse ── */}
            {/* <Button
              component="a"
              href={trace.langfuseUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="light"
              color="blue"
              size="sm"
              fullWidth
            >
              Open in Langfuse
            </Button> */}
            <Divider />
          </Stack>
        </ScrollArea>
      )}
    </Drawer>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

const CHANNEL_OPTIONS = [
  { value: "chat", label: "Chat" },
  { value: "voice", label: "Voice" },
  { value: "call", label: "600 Call" },
];

export default function TracesPage({
  traces,
  totalItems,
  page,
  totalPages,
  limit,
  activeUserId,
  activeFromDate,
  activeToDate,
  statusOptions,
  domainOptions,
}: TracesProps) {
  const router = useRouter();
  const [selectedTrace, setSelectedTrace] = useState<TraceRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);

  // ── Server-side filter state ───────────────────────────────────────────────
  const [userIdInput, setUserIdInput] = useState(activeUserId);
  const [fromDate, setFromDate] = useState(activeFromDate);
  const [toDate, setToDate] = useState(activeToDate);

  // ── Client-side filter state ───────────────────────────────────────────────
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<string | null>(null);

  const filteredTraces = traces.filter((t) => {
    if (statusFilter && t.status !== statusFilter) return false;
    if (domainFilter && t.domain !== domainFilter) return false;
    if (channelFilter && t.channel !== channelFilter) return false;
    return true;
  });

  // ── Selection helpers ──────────────────────────────────────────────────────
  const allSelected = filteredTraces.length > 0 && filteredTraces.every((t) => selectedIds.has(t.id));
  const someSelected = filteredTraces.some((t) => selectedIds.has(t.id));

  const toggleRow = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelectedIds(allSelected ? new Set() : new Set(filteredTraces.map((t) => t.id)));

  const handleDelete = async () => {
    if (selectedIds.size === 0) return;
    setIsDeleting(true);
    try {
     const data=  await fetch("/api/traces/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      console.log("🚀 ~ handleDelete ~ data:", data)
      setSelectedIds(new Set());
      router.replace(router.asPath);
    } finally {
      setIsDeleting(false);
    }
  };

  const applyServerFilters = () => {
    const q: Record<string, string> = { page: "1" };
    if (userIdInput.trim()) q.userId = userIdInput.trim();
    if (fromDate) q.fromDate = fromDate;
    if (toDate) q.toDate = toDate;
    router.push({ pathname: router.pathname, query: q });
  };

  const clearAllFilters = () => {
    setUserIdInput("");
    setFromDate("");
    setToDate("");
    setStatusFilter(null);
    setDomainFilter(null);
    setChannelFilter(null);
    router.push({ pathname: router.pathname, query: { page: "1" } });
  };

  const handlePageChange = (p: number) => {
    const q: Record<string, string> = { page: String(p) };
    if (activeUserId) q.userId = activeUserId;
    if (activeFromDate) q.fromDate = activeFromDate;
    if (activeToDate) q.toDate = activeToDate;
    router.push({ pathname: router.pathname, query: q });
  };

  const hasActiveFilters =
    activeUserId || activeFromDate || activeToDate ||
    statusFilter || domainFilter || channelFilter;

  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, totalItems);

  return (
    <>
      <TraceDrawer trace={selectedTrace} onClose={() => setSelectedTrace(null)} />

      <Stack gap={0}>
        <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
          <Text fw={400} fz={14} c="#4E5969">Analytics</Text>
          <Text fw={500} fz={14} c="#1D2129">Traces</Text>
        </Breadcrumbs>

        <Divider />

        <Group justify="space-between">
          {/* <Stack gap={0}>
            <Text fw={600} fz={24} c="#1D2129">Traces</Text>
            <Text fw={400} fz={14} c="#86909C">
              Request payloads, LLM latency, tool calls and system status
            </Text>
          </Stack> */}
          {/* <Text fz={14} c="#86909C">
            {totalItems.toLocaleString()} total traces
          </Text> */}
        </Group>
        {/* ── Filter bar ── */}
        <Box p="md">
          <Group gap="sm" wrap="wrap" justify="space-between">
            <Group>

              <TextInput
                placeholder="User ID"
                value={userIdInput}
                onChange={(e) => setUserIdInput(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && applyServerFilters()}
                size="xs"
                style={{ width: 160 }}
              />
              <TextInput
                type="date"
                label={undefined}
                placeholder="From"
                value={fromDate}
                onChange={(e) => setFromDate(e.currentTarget.value)}
                size="xs"
                style={{ width: 140 }}
              />
              <TextInput
                type="date"
                placeholder="To"
                value={toDate}
                onChange={(e) => setToDate(e.currentTarget.value)}
                size="xs"
                style={{ width: 140 }}
              />
              <Divider orientation="vertical" />
              <Select
                placeholder="Status"
                data={statusOptions.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))}
                value={statusFilter}
                onChange={setStatusFilter}
                clearable
                size="xs"
                style={{ width: 130 }}
              />
              <Select
                placeholder="Domain"
                data={domainOptions.map((d) => ({ value: d, label: d.charAt(0).toUpperCase() + d.slice(1) }))}
                value={domainFilter}
                onChange={setDomainFilter}
                clearable
                size="xs"
                style={{ width: 130 }}
              />
              <Select
                placeholder="Channel"
                data={CHANNEL_OPTIONS}
                value={channelFilter}
                onChange={setChannelFilter}
                clearable
                size="xs"
                style={{ width: 120 }}
              />

            </Group>
            <Group>
              {hasActiveFilters && (
                <Button size="xs" variant="subtle" style={{ border: '1px solid #E5E6EB' }} color="#1D2129" onClick={clearAllFilters}>
                  Reset
                </Button>
              )}
              <Button size="xs" variant="filled" color="#1C1C1C" onClick={applyServerFilters}>
                Search
              </Button>
            </Group>
          </Group>
        </Box>
        <Group pt={16} pr={20} pb={16} justify="space-between">
          <Text fw={500} c="#1D2129">Guardrail Traces</Text>
          {selectedIds.size > 0 && (
            <Group gap="sm">
              <Text fz={13} c="#86909C">{selectedIds.size} item{selectedIds.size > 1 ? "s" : ""} selected</Text>
              <Button
                size="xs"
                color="red"
                loading={isDeleting}
                onClick={handleDelete}
              >
                Delete
              </Button>
            </Group>
          )}
        </Group>
        <Card withBorder p={0}>
          <Box style={{ overflowX: "auto", overflowY: "auto", maxHeight: 600 }}>
            <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr style={{ backgroundColor: "#F7F9FB" }}>
                  <Table.Th w={40}>
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected && !allSelected}
                      onChange={toggleAll}
                    />
                  </Table.Th>
                  <Table.Th style={{ minWidth: 280 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Chat</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 140 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">User</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 120 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Domain</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 100 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Latency</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 150 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Created Time</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 90 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Status</Text>
                  </Table.Th>
                  <Table.Th style={{ minWidth: 80 }}>
                    <Text fz={12} fw={600} c="#86909C" tt="uppercase">Action</Text>
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>

              <Table.Tbody>
                {traces.length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={8}>
                      <Text ta="center" c="#86909C" py="xl">No traces found.</Text>
                    </Table.Td>
                  </Table.Tr>
                )}
                {filteredTraces.map((trace) => (
                  <Table.Tr key={trace.id} bg={selectedIds.has(trace.id) ? "blue.0" : undefined}>
                    <Table.Td>
                      <Checkbox
                        checked={selectedIds.has(trace.id)}
                        onChange={() => toggleRow(trace.id)}
                      />
                    </Table.Td>
                    {/* ── Chat column ── */}
                    <Table.Td>
                      <Stack gap={4}>
                        <Text fz={13} fw={500} c="#1D2129" lineClamp={2} style={{ maxWidth: 300 }}>
                          {trace.inputMessage || "N/A"}
                        </Text>
                        <Group gap={6}>
                          <Badge color={CHANNEL_COLORS[trace.channel] ?? "blue"} variant="light" size="xs">
                            {CHANNEL_LABELS[trace.channel] ?? trace.channel}
                          </Badge>
                          {trace.toolNames.length > 0 && (
                            <Badge color="gray" variant="light" size="xs">
                              {trace.toolNames.length} tool{trace.toolNames.length > 1 ? "s" : ""}
                            </Badge>
                          )}
                        </Group>
                      </Stack>
                    </Table.Td>

                    {/* ── User column ── */}
                    <Table.Td>
                      <Text fz={13} c="#1D2129">{trace.userId || "—"}</Text>
                    </Table.Td>

                    {/* ── Domain column ── */}
                    <Table.Td>
                      {trace.domain && trace.domain !== "unknown" ? (
                        <Badge color={domainColor(trace.domain)} variant="light" size="sm" tt="capitalize">
                          {trace.domain}
                        </Badge>
                      ) : (
                        <Text fz={13} c="#86909C">—</Text>
                      )}
                    </Table.Td>

                    {/* ── Latency column ── */}
                    <Table.Td>
                      <Text fz={13} c={trace.latencyMs > 3000 ? "red" : trace.latencyMs > 1500 ? "orange" : "#1D2129"}>
                        {trace.latencyMs > 0 ? `${trace.latencyMs.toLocaleString()} ms` : "—"}
                      </Text>
                    </Table.Td>

                    {/* ── Created Time column ── */}
                    <Table.Td>
                      <Text fz={13} c="#4E5969">{formatDate(trace.timestamp)}</Text>
                    </Table.Td>

                    {/* ── Status column ── */}
                    <Table.Td>
                      <StatusBadge status={trace.status} />
                    </Table.Td>

                    {/* ── Action column ── */}
                    <Table.Td>
                      <Tooltip label="View details" withArrow position="left">
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          onClick={() => setSelectedTrace(trace)}
                        >
                          <Image src={SearchIcon} alt="View" width={16} height={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Box>

          {totalPages > 1 && (
            <>
              <Divider />
              <Group justify="space-between" px="md" py="sm">
                <Text fz={13} c="#86909C">
                  Showing {start}–{end} of {totalItems.toLocaleString()}
                </Text>
                <Pagination
                  total={totalPages}
                  value={page}
                  onChange={handlePageChange}
                  size="sm"
                />
              </Group>
            </>
          )}
        </Card>
      </Stack>
    </>
  );
}

// ─── Data fetching ─────────────────────────────────────────────────────────────

export const getServerSideProps: GetServerSideProps<TracesProps> = async ({
  query,
}) => {
  const LIMIT = 10;
  const page = Math.max(1, Number(query.page ?? 1));
  const langfuseHost = process.env.LANGFUSE_BASE_URL ?? "http://localhost:3000";

  // ── Build Langfuse query string ────────────────────────────────────────────
  const params = new URLSearchParams({ limit: String(LIMIT), page: String(page) });
  if (query.userId) params.set("userId", String(query.userId));
  if (query.fromDate) params.set("fromTimestamp", new Date(String(query.fromDate)).toISOString());
  if (query.toDate) params.set("toTimestamp", new Date(String(query.toDate) + "T23:59:59Z").toISOString());

  try {
    const data = await langfuseFetch<any>(`/traces?${params.toString()}`);

    const traces: TraceRow[] = (data.data ?? []).map((t: any) => {
      // ── Output parsing ──────────────────────────────────────────────────────
      const out =
        typeof t.output === "string"
          ? (() => { try { return JSON.parse(t.output); } catch { return {}; } })()
          : (t.output ?? {});

      const errorMessage: string | null = out.error_message ?? null;
      const guardrailResultValue: string = out.guardrail_result?.result ?? "unknown";
      const guardrailResult: string | null =
        guardrailResultValue !== "passed" && out.guardrail_result != null
          ? JSON.stringify(out.guardrail_result, null, 2)
          : null;

      const status: string = errorMessage ? "error" : guardrailResultValue;

      // ── Channel ─────────────────────────────────────────────────────────────
      const inputMeta = t.input?.metadata ?? {};
      const rawChannel: string = inputMeta.input_channel ?? channelFromTags(t.tags ?? []);
      const channelKey = (() => {
        const c = rawChannel.toLowerCase().trim();
        if (c === "voice") return "voice";
        if (c === "call" || c.includes("600")) return "call";
        return "chat";
      })();


      // ── Input: first human message ─────────────────────────────────────────
      const inputMsg = t.input?.messages?.[0];
      const inputMessage: string =
        typeof inputMsg?.content === "string" ? inputMsg.content.trim() : "";

      // ── Conversation: full history from output.messages ────────────────────
      const rawMessages: any[] = Array.isArray(out.messages) ? out.messages : [];
      const conversation: ConversationMessage[] = rawMessages
        .filter((m: any) => m?.type === "human" || m?.type === "ai")
        .map((m: any) => ({
          type: m.type as "human" | "ai",
          content: typeof m.content === "string" ? m.content.trim() : "",
        }))
        .filter((m) => m.content.length > 0);

      // ── Tools ────────────────────────────────────────────────────────────────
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
    });

    const statusOptions = [...new Set(traces.map((t) => t.status))].sort();
    const domainOptions = [...new Set(traces.map((t) => t.domain).filter((d) => d !== "unknown"))].sort();

    return {
      props: {
        traces,
        totalItems: data.meta?.totalItems ?? 0,
        page,
        totalPages: data.meta?.totalPages ?? 1,
        limit: LIMIT,
        activeUserId: String(query.userId ?? ""),
        activeFromDate: String(query.fromDate ?? ""),
        activeToDate: String(query.toDate ?? ""),
        statusOptions,
        domainOptions,
      },
    };
  } catch (err) {
    console.error("Langfuse traces fetch error:", err);
    return {
      props: {
        traces: [], totalItems: 0, page: 1, totalPages: 1, limit: LIMIT,
        activeUserId: "", activeFromDate: "", activeToDate: "",
        statusOptions: [], domainOptions: [],
      },
    };
  }
};
