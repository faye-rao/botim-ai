import { useEffect, useRef, useState } from "react";
import { Box, Button, Card, Group, Loader, Progress, ScrollArea, Stack, Table, Text, Tooltip } from "@mantine/core";
import { DonutChart } from "@mantine/charts";
import Link from "next/link";
import { useRouter } from "next/router";
import type { BatchAggregate, BatchRun, BatchSessionResult } from "../../lib/batchStore";
import { SCENARIO_CATALOG } from "../../lib/scenarios";

function BotimTag({ bg, color, children }: { bg: string; color: string; children: React.ReactNode }) {
  return (
    <span
      style={{
        background: bg,
        color,
        borderRadius: 4,
        padding: "2px 8px",
        fontSize: 12,
        fontWeight: 500,
        lineHeight: "20px",
        display: "inline-block",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

const STATUS_STYLE: Record<string, { bg: string; color: string }> = {
  running: { bg: "#E6F4FF", color: "#0091FF" },
  completed: { bg: "#EAFAEE", color: "#30D158" },
  errored: { bg: "#FFECEC", color: "#FF4245" },
  aborted: { bg: "#FFF4EA", color: "#FF9230" },
};

const BATCH_STATUS_STYLE: Record<string, { bg: string; color: string }> = {
  queued: { bg: "#F2F3F5", color: "#86909C" },
  running: { bg: "#E6F4FF", color: "#0091FF" },
  completed: { bg: "#EAFAEE", color: "#30D158" },
  errored: { bg: "#FFECEC", color: "#FF4245" },
  cancelled: { bg: "#FFF4EA", color: "#FF9230" },
};

const FAILURE_COLORS: Record<string, string> = {
  misroute: "#6D7CFF",
  missing_data: "#FF9230",
  tool_error: "#FF4245",
  hallucination: "#A855F7",
  timeout: "#F59E0B",
  infinite_loop: "#EF4444",
  other: "#86909C",
};

function srColor(sr: number) {
  if (sr >= 0.9) return { bg: "#EAFAEE", color: "#30D158" };
  if (sr >= 0.7) return { bg: "#FFF4EA", color: "#FF9230" };
  return { bg: "#FFECEC", color: "#FF4245" };
}

function StatCard({
  label,
  value,
  sub,
  valueColor,
  children,
}: {
  label: string;
  value?: React.ReactNode;
  sub?: string;
  valueColor?: string;
  children?: React.ReactNode;
}) {
  return (
    <Card style={{ border: "1px solid #E5E6EB", borderRadius: 8, flex: 1, minWidth: 160 }} p={16}>
      <Text style={{ fontSize: 12, color: "#86909C", marginBottom: 6 }}>{label}</Text>
      {value !== undefined && (
        <Text style={{ fontSize: 28, fontWeight: 700, color: valueColor ?? "#1D2129", lineHeight: "36px" }}>
          {value}
        </Text>
      )}
      {sub && <Text style={{ fontSize: 12, color: "#86909C", marginTop: 2 }}>{sub}</Text>}
      {children}
    </Card>
  );
}

export default function BatchDetailPage() {
  const router = useRouter();
  const { id } = router.query as { id: string };

  const [batch, setBatch] = useState<BatchRun | null>(null);
  const [results, setResults] = useState<BatchSessionResult[]>([]);
  const [agg, setAgg] = useState<BatchAggregate | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const esRef = useRef<EventSource | null>(null);

  // Initial fetch
  useEffect(() => {
    if (!id) return;
    fetch(`/api/playground/batches/${id}`)
      .then((r) => r.json())
      .then(({ batch: b, results: r }) => {
        setBatch(b);
        setResults(r ?? []);
        setAgg(b?.aggregate ?? null);
      })
      .finally(() => setLoading(false));
  }, [id]);

  // SSE subscription
  useEffect(() => {
    if (!id) return;

    const es = new EventSource(`/api/playground/batches/${id}/stream`);
    esRef.current = es;

    es.addEventListener("batch.session.started", (e) => {
      const data = JSON.parse(e.data);
      setResults((prev) => {
        const next = [...prev];
        next[data.index] = {
          sessionId: data.sessionId,
          scenarioId: data.scenarioId,
          index: data.index,
          status: "running",
          success: null,
          startedAt: new Date().toISOString(),
        };
        return next;
      });
    });

    es.addEventListener("batch.session.completed", (e) => {
      const data = JSON.parse(e.data);
      setResults((prev) =>
        prev.map((r) =>
          r?.sessionId === data.sessionId
            ? {
                ...r,
                status: "completed",
                success: data.success,
                latencyMs: data.latencyMs,
                failureReason: data.failureReason,
                endedAt: new Date().toISOString(),
              }
            : r
        )
      );
    });

    es.addEventListener("batch.aggregate.update", (e) => {
      setAgg(JSON.parse(e.data));
    });

    es.addEventListener("batch.completed", (e) => {
      const data = JSON.parse(e.data);
      setBatch((prev) => (prev ? { ...prev, status: data.status, aggregate: data.aggregate } : prev));
      if (data.aggregate) setAgg(data.aggregate);
      es.close();
    });

    es.onerror = () => es.close();

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [id]);

  const handleCancel = async () => {
    if (!id) return;
    setCancelling(true);
    try {
      await fetch(`/api/playground/batches/${id}/cancel`, { method: "POST" });
      setBatch((prev) => (prev ? { ...prev, status: "cancelled" } : prev));
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <Group justify="center" pt="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  if (!batch) {
    return (
      <Stack align="center" pt="xl" gap={8}>
        <Text c="#86909C">Batch run not found.</Text>
        <Button component={Link} href="/batches" size="sm" variant="default">
          ← Back to Batches
        </Button>
      </Stack>
    );
  }

  const batchSt = BATCH_STATUS_STYLE[batch.status] ?? BATCH_STATUS_STYLE.queued;
  const total = batch.scenarioIds.length;
  const completedCount = agg?.completed ?? results.filter((r) => r && r.status !== "running").length;
  const progressPct = total > 0 ? Math.round((completedCount / total) * 100) : 0;
  const srValue = agg?.successRate ?? null;
  const srC = srValue != null ? srColor(srValue) : null;

  // Donut chart data
  const donutData =
    agg && Object.keys(agg.failureDistribution).length > 0
      ? Object.entries(agg.failureDistribution).map(([reason, count]) => ({
          name: reason,
          value: count,
          color: FAILURE_COLORS[reason] ?? "#86909C",
        }))
      : null;

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <Group gap={6}>
        <Text
          component={Link}
          href="/batches"
          style={{ fontSize: 14, color: "#4E5969", textDecoration: "none", cursor: "pointer" }}
        >
          Batch Runs
        </Text>
        <Text style={{ fontSize: 14, color: "#C9CDD4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1D2129" }}>{batch.tag || batch.id.slice(0, 8)}</Text>
      </Group>

      {/* Title row */}
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={4}>
          <Group gap={8} align="center">
            <Text style={{ fontSize: 20, fontWeight: 600, color: "#1D2129", lineHeight: "28px" }}>
              {batch.tag ? `Batch: ${batch.tag}` : `Batch Run`}
            </Text>
            <BotimTag bg={batchSt.bg} color={batchSt.color}>
              {batch.status}
            </BotimTag>
          </Group>
          <Text style={{ fontSize: 13, color: "#86909C" }}>
            {batch.agentVersion} · {batch.persona} persona · {batch.concurrency}x concurrency · started{" "}
            {new Date(batch.startedAt).toLocaleString()}
          </Text>
        </Stack>
        {(batch.status === "running" || batch.status === "queued") && (
          <Button
            size="sm"
            style={{ background: "#FFECEC", color: "#FF4245", border: "1px solid #FFCDD0" }}
            loading={cancelling}
            onClick={handleCancel}
          >
            Cancel
          </Button>
        )}
      </Group>

      {/* 4 stat cards */}
      <Group gap={12} align="stretch" wrap="nowrap" style={{ overflowX: "auto" }}>
        {/* Success rate */}
        <StatCard
          label="Success Rate"
          value={srValue != null ? `${Math.round(srValue * 100)}%` : "—"}
          sub={agg ? `${agg.completed - agg.failed} passed / ${agg.total} total` : undefined}
          valueColor={srC?.color}
        />

        {/* Avg latency */}
        <StatCard
          label="Avg Latency"
          value={agg?.avgLatencyMs ? `${(agg.avgLatencyMs / 1000).toFixed(1)}s` : "—"}
          sub={agg?.p95LatencyMs ? `P95: ${(agg.p95LatencyMs / 1000).toFixed(1)}s` : undefined}
        />

        {/* Progress */}
        <Card style={{ border: "1px solid #E5E6EB", borderRadius: 8, flex: 1, minWidth: 160 }} p={16}>
          <Text style={{ fontSize: 12, color: "#86909C", marginBottom: 6 }}>Progress</Text>
          <Group gap={6} align="baseline" mb={6}>
            <Text style={{ fontSize: 28, fontWeight: 700, color: "#1D2129", lineHeight: "36px" }}>
              {completedCount}/{total}
            </Text>
            {batch.status === "running" && <Loader size={12} />}
          </Group>
          <Progress
            value={progressPct}
            color={batch.status === "cancelled" ? "#FF9230" : batch.status === "errored" ? "#FF4245" : "#30D158"}
            size="sm"
            radius="xl"
          />
          <Text style={{ fontSize: 12, color: "#86909C", marginTop: 4 }}>{progressPct}% complete</Text>
        </Card>

        {/* Failure distribution */}
        <Card style={{ border: "1px solid #E5E6EB", borderRadius: 8, flex: 1, minWidth: 200 }} p={16}>
          <Text style={{ fontSize: 12, color: "#86909C", marginBottom: 6 }}>Failure Distribution</Text>
          {donutData ? (
            <Group gap={8} align="flex-start">
              <DonutChart data={donutData} size={80} thickness={14} withTooltip tooltipDataSource="segment" />
              <Stack gap={3} style={{ flex: 1 }}>
                {donutData.map((d) => (
                  <Group key={d.name} gap={4}>
                    <Box
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        background: d.color,
                        flexShrink: 0,
                        marginTop: 2,
                      }}
                    />
                    <Text style={{ fontSize: 11, color: "#4E5969" }}>
                      {d.name} ({d.value})
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Group>
          ) : (
            <Text style={{ fontSize: 13, color: "#86909C", marginTop: 8 }}>
              {agg?.failed === 0 ? "No failures" : "No data yet"}
            </Text>
          )}
        </Card>
      </Group>

      {/* Results table */}
      <Box style={{ border: "1px solid #E5E6EB", borderRadius: 8, overflow: "hidden" }}>
        <Box style={{ padding: "12px 16px", borderBottom: "1px solid #E5E6EB", background: "#F7F8FA" }}>
          <Text style={{ fontSize: 14, fontWeight: 600, color: "#1D2129" }}>Session Results</Text>
        </Box>
        <ScrollArea>
          <Table highlightOnHover>
            <Table.Thead style={{ background: "#F7F8FA" }}>
              <Table.Tr>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>#</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Scenario</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Status</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Result</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Latency</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Response Preview</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {results.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Text size="sm" c="#86909C" ta="center" py="xl">
                      {batch.status === "queued" ? "Waiting to start…" : "No results yet."}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {results.map((r, i) => {
                if (!r) return null;
                const st = STATUS_STYLE[r.status] ?? STATUS_STYLE.completed;
                const scenario = SCENARIO_CATALOG[r.scenarioId];
                return (
                  <Table.Tr key={r.sessionId ?? i}>
                    <Table.Td>
                      <Text style={{ fontSize: 12, color: "#86909C" }}>{r.index + 1}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={2}>
                        <Text style={{ fontSize: 12, color: "#1D2129", fontWeight: 500 }}>
                          {scenario?.name ?? r.scenarioId}
                        </Text>
                        <Text style={{ fontSize: 11, color: "#86909C" }}>{r.sessionId}</Text>
                      </Stack>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <BotimTag bg={st.bg} color={st.color}>
                          {r.status}
                        </BotimTag>
                        {r.status === "running" && <Loader size={10} />}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {r.success === null ? (
                        <Text style={{ fontSize: 12, color: "#86909C" }}>—</Text>
                      ) : r.success ? (
                        <BotimTag bg="#EAFAEE" color="#30D158">
                          PASS
                        </BotimTag>
                      ) : (
                        <Tooltip label={r.failureReason ?? "unknown"} withArrow>
                          <span>
                            <BotimTag bg="#FFECEC" color="#FF4245">
                              FAIL
                            </BotimTag>
                          </span>
                        </Tooltip>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text style={{ fontSize: 12, color: "#4E5969" }}>
                        {r.latencyMs != null ? `${(r.latencyMs / 1000).toFixed(2)}s` : "—"}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 360 }}>
                      <Text
                        style={{
                          fontSize: 12,
                          color: "#4E5969",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {r.agentResponse
                          ? `"${r.agentResponse.slice(0, 120)}${r.agentResponse.length > 120 ? "…" : ""}"`
                          : "—"}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Box>

      {/* Scenario breakdown */}
      {agg && Object.keys(agg.byScenario).length > 0 && (
        <Box style={{ border: "1px solid #E5E6EB", borderRadius: 8, overflow: "hidden" }}>
          <Box style={{ padding: "12px 16px", borderBottom: "1px solid #E5E6EB", background: "#F7F8FA" }}>
            <Text style={{ fontSize: 14, fontWeight: 600, color: "#1D2129" }}>Scenario Breakdown</Text>
          </Box>
          <ScrollArea>
            <Table>
              <Table.Thead style={{ background: "#F7F8FA" }}>
                <Table.Tr>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Scenario</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Runs</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Success Rate</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Avg Latency</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Last Failure</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {Object.entries(agg.byScenario).map(([sid, entry]) => {
                  const scenario = SCENARIO_CATALOG[sid];
                  const c = srColor(entry.successRate);
                  return (
                    <Table.Tr key={sid}>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129", fontWeight: 500 }}>
                          {scenario?.name ?? sid}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>{entry.count}</Text>
                      </Table.Td>
                      <Table.Td>
                        <BotimTag bg={c.bg} color={c.color}>
                          {Math.round(entry.successRate * 100)}%
                        </BotimTag>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>
                          {entry.avgLatencyMs > 0 ? `${(entry.avgLatencyMs / 1000).toFixed(2)}s` : "—"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909C" }}>{entry.lastFailureReason ?? "—"}</Text>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Box>
      )}
    </Stack>
  );
}
