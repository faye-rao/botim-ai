import {
  Badge,
  Box,
  Breadcrumbs,
  Card,
  Divider,
  Group,
  Paper,
  Progress,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import TotalRequestsIcon from "/public/total-requests-icon.svg";
import BlockedRequestsIcon from "/public/blocked-requests-icon.svg";
import PassedRequestsIcon from "/public/passed-requests-icon.svg";
import AverageLatencyIcon from "/public/average-latency-icon.svg";
import DownArrowIcon from "/public/down-arrow.svg";
import UpArrowIcon from "/public/up-arrow.svg";
import SuccessRateBackground from "/public/success-rate-background.png";
import Image from "next/image";
import { BarChart, LineChart } from "@mantine/charts";
import { GetServerSideProps } from "next";
import { fromDaysAgo, langfuseFetch, toDMY } from "../../lib/langfuse";
import { useState } from "react";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ChartRow {
  date: string;
  "Botim AI chat": number;
  "Botim AI voice": number;
  "600 Call": number;
}

interface ChannelStat {
  total: number;
  trend: number; // percentage vs previous period
}

interface AgentStat {
  domain: string;
  count: number; // extrapolated to full population
  percentage: number; // % of total requests
  avgLatencyMs: number;
  errorCount: number;
}

interface LatencyTrendRow {
  date: string;
  "Botim AI chat": number;
  "Botim AI voice": number;
  "600 Call": number;
}

interface LatencyBucket {
  range: string;
  "Botim AI chat": number;
  "Botim AI voice": number;
  "600 Call": number;
}

interface ToolStat {
  tool: string;
  count: number;
  percentage: number;
}

interface ModelUsageStat {
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputCost: number;
  outputCost: number;
  totalCost: number;
  percentage: number;
  observations: number;
}

interface TokenTrendRow {
  date: string;
  tokens: number;
}

interface DashboardProps {
  totalRequests: number;
  blocked: number;
  passed: number;
  avgLatencyMs: number;
  chartData: ChartRow[];
  channels: {
    chat: ChannelStat;
    voice: ChannelStat;
    call: ChannelStat;
  };
  successRate: { total: number; chat: number; voice: number; call: number };
  errorCount: { total: number; chat: number; voice: number; call: number };
  agentStats: AgentStat[];
  agentChartData: { agent: string; "Botim AI chat": number; "Botim AI voice": number; "600 Call": number }[];
  latencyTrend: LatencyTrendRow[];
  latencyDistribution: LatencyBucket[];
  minLatencyMs: number;
  maxLatencyMs: number;
  toolStats: ToolStat[];
  totalToolCalls: number;
  tracesWithTools: number;
  avgToolsPerRequest: number;
  toolChartData: { tool: string; "Botim AI chat": number; "Botim AI voice": number; "600 Call": number }[];
  modelUsage: ModelUsageStat[];
  tokenTrend: TokenTrendRow[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCost: number;
  avgTokensPerConversation: number;
  avgCostPerConversation: number;
  hasCostData: boolean;
}

// ─── Domain colors ─────────────────────────────────────────────────────────────

const DOMAIN_COLORS: Record<string, string> = {
  remittance: "#00C48C",
  general: "#4E6AFF",
  faq: "#F78000",
  unknown: "#86909C",
};
function getDomainColor(domain: string): string {
  return DOMAIN_COLORS[domain.toLowerCase()] ?? "#A335EE";
}

const MODEL_PALETTE = [
  "#4E6AFF",
  "#00C48C",
  "#F78000",
  "#FF6B6B",
  "#A335EE",
  "#00D2E0",
  "#FFBD82",
  "#30D158",
  "#FF9F0A",
  "#86909C",
];
function getModelColor(index: number): string {
  return MODEL_PALETTE[index % MODEL_PALETTE.length];
}

// ─── Chart config ─────────────────────────────────────────────────────────────

const chartSeries = [
  { name: "Botim AI chat", color: "#00D2E0" },
  { name: "Botim AI voice", color: "#FFBD82" },
  { name: "600 Call", color: "#A9B1FF", strokeDasharray: "5 5" },
];

const xAxisProps = {
  tickFormatter: (val: string) => {
    const [day, month] = val.split("/");
    return `${parseInt(month)}.${day}`;
  },
};

// ─── Custom tooltip ───────────────────────────────────────────────────────────

function ChartCustomTooltip({ label, payload }: { label?: string | number; payload?: readonly any[] }) {
  if (!payload?.length) return null;
  return (
    <Paper shadow="sm" p="xs" withBorder>
      <Text size="xs" c="dimmed" mb={6}>
        {label}
      </Text>
      <Stack gap={4}>
        {payload.map((item: any) => (
          <Group key={item.name} justify="space-between" gap={24}>
            <Group gap={6}>
              <Box w={10} h={10} style={{ borderRadius: 2, backgroundColor: item.color, flexShrink: 0 }} />
              <Text size="xs">{item.name}</Text>
            </Group>
            <Text size="xs" fw={600}>
              {item.value}
            </Text>
          </Group>
        ))}
      </Stack>
    </Paper>
  );
}

// ─── Progress styles ───────────────────────────────────────────────────────────

const progressStyles = {
  section: {
    background: "linear-gradient(270deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.4) 100%)",
    backgroundColor: "#1C1C1C",
  },
};

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function DashboardPage({
  totalRequests,
  blocked,
  passed,
  avgLatencyMs,
  chartData,
  channels,
  successRate,
  errorCount,
  agentStats,
  agentChartData,
  latencyTrend,
  latencyDistribution,
  minLatencyMs,
  maxLatencyMs,
  toolStats,
  totalToolCalls,
  tracesWithTools,
  avgToolsPerRequest,
  toolChartData,
  modelUsage,
  tokenTrend,
  totalInputTokens,
  totalOutputTokens,
  totalTokens,
  totalCost,
  avgTokensPerConversation,
  avgCostPerConversation,
  hasCostData,
}: DashboardProps) {
  const [activeTab, setActiveTab] = useState("KPI");

  const tooltipContent = ({ label, payload }: any) => <ChartCustomTooltip label={label} payload={payload} />;

  return (
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Text fw={400} fz={14} c="#4E5969">
          Analytics
        </Text>
        <Text fw={500} fz={14} c="#1D2129">
          Dashboard
        </Text>
      </Breadcrumbs>
      <Divider />
      <Group justify="space-between">
        <Stack gap={0}>
          <Text fw={600} fz={24} c="#1D2129">
            Analytics
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Monitor guardrails, sessions, and traces
          </Text>
        </Stack>
        <SegmentedControl
          data={["KPI", "Response", "Agents", "Tool Calls", "Usage"]}
          value={activeTab}
          onChange={setActiveTab}
        />
      </Group>

      {activeTab === "KPI" && (
        <>
          {/* ── Summary cards (always shown) ── */}
          <Group grow>
            <Card bg="linear-gradient(242.79deg, #F0F2FF 0%, #FFFFFF 53.3%)" withBorder>
              <Card.Section p={20}>
                <Group justify="space-between">
                  <Stack gap={8}>
                    <Text c="#1D2129" size="sm">
                      Total Requests
                    </Text>
                    <Text fz={24} c="#1D2129">
                      {totalRequests.toLocaleString()}
                    </Text>
                  </Stack>
                  <Image src={TotalRequestsIcon} alt="total-requests-icon" />
                </Group>
              </Card.Section>
            </Card>
            <Card bg="linear-gradient(242.79deg, #FFEBEF 0%, #FFFFFF 53.3%)" withBorder>
              <Card.Section p={20}>
                <Group justify="space-between">
                  <Stack gap={8}>
                    <Text c="#1D2129" size="sm">
                      Blocked
                    </Text>
                    <Text fz={24} c="#1D2129">
                      {blocked.toLocaleString()}
                    </Text>
                  </Stack>
                  <Image src={BlockedRequestsIcon} alt="blocked-requests-icon" />
                </Group>
              </Card.Section>
            </Card>
            <Card bg="linear-gradient(242.79deg, #F0F2FF 0%, #FFFFFF 53.3%)" withBorder>
              <Card.Section p={20}>
                <Group justify="space-between">
                  <Stack gap={8}>
                    <Text c="#1D2129" size="sm">
                      Passed
                    </Text>
                    <Text fz={24} c="#1D2129">
                      {passed.toLocaleString()}
                    </Text>
                  </Stack>
                  <Image src={PassedRequestsIcon} alt="passed-requests-icon" />
                </Group>
              </Card.Section>
            </Card>
            <Card bg="linear-gradient(242.79deg, #F0F2FF 0%, #FFFFFF 53.3%)" withBorder>
              <Card.Section p={20}>
                <Group justify="space-between">
                  <Stack gap={8}>
                    <Text c="#1D2129" size="sm">
                      Avg Latency
                    </Text>
                    <Text fz={24} c="#1D2129">
                      {avgLatencyMs.toLocaleString()}
                      <span style={{ color: "#86909C", fontSize: 14 }}>ms</span>
                    </Text>
                  </Stack>
                  <Image src={AverageLatencyIcon} alt="average-latency-icon" />
                </Group>
              </Card.Section>
            </Card>
          </Group>
          {/* ── Line chart + Success Rate ── */}
          <Group gap={16} align="stretch">
            <Card withBorder radius={12} flex={1}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Request Volume by Channel
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <Group>
                  <Stack>
                    <Stack gap={4} bg="#F7F9FB" p={12} style={{ borderRadius: 8 }}>
                      <Text c="#86909C" size="xs">
                        Botim AI chat
                      </Text>
                      <Group gap={8}>
                        <Text fw={600} c="#1D2129" size="lg">
                          {channels.chat.total.toLocaleString()}
                        </Text>
                        <Group gap={4}>
                          <Image src={channels.chat.trend >= 0 ? UpArrowIcon : DownArrowIcon} alt="trend" />
                          <Text size="xs" c={channels.chat.trend >= 0 ? "#30D158" : "#FF4245"}>
                            {Math.abs(channels.chat.trend).toFixed(1)}%
                          </Text>
                        </Group>
                      </Group>
                    </Stack>
                    <Stack gap={4} p={12} style={{ borderRadius: 8 }}>
                      <Text c="#86909C" size="xs">
                        Botim AI voice
                      </Text>
                      <Group gap={8}>
                        <Text fw={600} c="#1D2129" size="lg">
                          {channels.voice.total.toLocaleString()}
                        </Text>
                        <Group gap={4}>
                          <Image src={channels.voice.trend >= 0 ? UpArrowIcon : DownArrowIcon} alt="trend" />
                          <Text size="xs" c={channels.voice.trend >= 0 ? "#30D158" : "#FF4245"}>
                            {Math.abs(channels.voice.trend).toFixed(1)}%
                          </Text>
                        </Group>
                      </Group>
                    </Stack>
                    <Stack gap={4} p={12} style={{ borderRadius: 8 }}>
                      <Text c="#86909C" size="xs">
                        600 Call
                      </Text>
                      <Group gap={8}>
                        <Text fw={600} c="#1D2129" size="lg">
                          {channels.call.total.toLocaleString()}
                        </Text>
                        <Group gap={4}>
                          <Image src={channels.call.trend >= 0 ? UpArrowIcon : DownArrowIcon} alt="trend" />
                          <Text size="xs" c={channels.call.trend >= 0 ? "#30D158" : "#FF4245"}>
                            {Math.abs(channels.call.trend).toFixed(1)}%
                          </Text>
                        </Group>
                      </Group>
                    </Stack>
                  </Stack>
                  <LineChart
                    h={220}
                    flex={1}
                    data={chartData}
                    dataKey="date"
                    series={chartSeries}
                    curveType="monotone"
                    withLegend={false}
                    dotProps={{ r: 0, strokeWidth: 0 }}
                    activeDotProps={{ r: 5, strokeWidth: 2 }}
                    xAxisProps={xAxisProps}
                    tooltipProps={{ content: tooltipContent }}
                  />
                </Group>
              </Card.Section>
            </Card>

            <Card
              w="25%"
              style={{ backgroundColor: "#1C1C1C", backgroundImage: `url('${SuccessRateBackground.src}')` }}
            >
              <Card.Section p="16px 20px">
                <Text c="#FFFFFF" fw={600}>
                  Success Rate
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <Stack gap={16}>
                  <Stack gap={8}>
                    <Text c="#FFFFFF" size="sm">
                      Total
                    </Text>
                    <Text fz={24} fw={600} c="#FFFFFF">
                      {successRate.total.toLocaleString()}
                    </Text>
                  </Stack>
                  <Stack>
                    <Group justify="space-between">
                      <Text bg="#00D2E0" flex={1} p="0 12" size="xs" lh="40px" c="white" style={{ borderRadius: 6 }}>
                        Botim AI Chat
                      </Text>
                      <Text fw={600} size="lg" c="#FFFFFF">
                        {successRate.chat.toLocaleString()}
                      </Text>
                    </Group>
                    <Group justify="space-between">
                      <Text
                        bg="#011EE60D"
                        flex={1}
                        p="0 12"
                        size="xs"
                        lh="40px"
                        c="white"
                        style={{ borderRadius: 6 }}
                      >
                        Botim AI Voice
                      </Text>
                      <Text fw={600} size="lg" c="#FFFFFF">
                        {successRate.voice.toLocaleString()}
                      </Text>
                    </Group>
                    <Group justify="space-between">
                      <Text
                        bg="#011EE60D"
                        flex={1}
                        p="0 12"
                        size="xs"
                        lh="40px"
                        c="white"
                        style={{ borderRadius: 6 }}
                      >
                        600 Call
                      </Text>
                      <Text fw={600} size="lg" c="#FFFFFF">
                        {successRate.call.toLocaleString()}
                      </Text>
                    </Group>
                  </Stack>
                </Stack>
              </Card.Section>
            </Card>
          </Group>

          {/* ── Bar chart + Error Count ── */}
          <Group align="stretch">
            <Card withBorder flex={1}>
              <Stack>
                <Text c="#1D2129" fw={600}>
                  Request Volume by Channel
                </Text>
                <BarChart
                  h={220}
                  data={chartData}
                  dataKey="date"
                  series={chartSeries}
                  xAxisProps={xAxisProps}
                  tooltipProps={{ content: tooltipContent }}
                />
              </Stack>
            </Card>

            <Card w="25%" withBorder>
              <Card.Section p="16px 20px">
                <Text fw={600} c="#1D2129">
                  Error Count
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <Stack gap={16}>
                  <Stack gap={8}>
                    <Text c="#86909C" size="sm">
                      Total
                    </Text>
                    <Text c="#1D2129" size="xl" fw={600}>
                      {errorCount.total.toLocaleString()}
                    </Text>
                  </Stack>
                  <Stack gap={8}>
                    <Group justify="space-between">
                      <Text c="#1D2129" size="xs">
                        Botim AI Chat
                      </Text>
                      <Text size="lg" fw={600} c="#1D2129">
                        {errorCount.chat.toLocaleString()}
                      </Text>
                    </Group>
                    <Progress
                      value={errorCount.total ? (errorCount.chat / errorCount.total) * 100 : 0}
                      styles={progressStyles}
                    />
                    <Group justify="space-between">
                      <Text c="#1D2129" size="xs">
                        Botim AI Voice
                      </Text>
                      <Text size="lg" fw={600} c="#1D2129">
                        {errorCount.voice.toLocaleString()}
                      </Text>
                    </Group>
                    <Progress
                      value={errorCount.total ? (errorCount.voice / errorCount.total) * 100 : 0}
                      styles={progressStyles}
                    />
                    <Group justify="space-between">
                      <Text c="#1D2129" size="xs">
                        600 Call
                      </Text>
                      <Text size="lg" fw={600} c="#1D2129">
                        {errorCount.call.toLocaleString()}
                      </Text>
                    </Group>
                    <Progress
                      value={errorCount.total ? (errorCount.call / errorCount.total) * 100 : 0}
                      styles={progressStyles}
                    />
                  </Stack>
                </Stack>
              </Card.Section>
            </Card>
          </Group>
        </>
      )}

      {activeTab === "Agents" && (
        <Group gap={16} align="stretch">
          <Stack flex={1} gap={16}>
            <Card withBorder>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Requests by Agent
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <BarChart
                  h={200}
                  data={agentChartData}
                  dataKey="agent"
                  series={chartSeries}
                  tooltipProps={{ content: tooltipContent }}
                />
              </Card.Section>
            </Card>

            <Group gap={16} align="stretch" grow>
              <Card withBorder>
                <Card.Section p="16px 20px 0">
                  <Text c="#1D2129" fw={600}>
                    Avg Latency by Agent
                  </Text>
                  <Text c="#86909C" size="xs" mt={2}>
                    Average end-to-end latency per agent (ms)
                  </Text>
                </Card.Section>
                <Card.Section p={20}>
                  <BarChart
                    h={200}
                    data={agentStats.map((s) => ({ agent: s.domain, "Avg Latency": s.avgLatencyMs }))}
                    dataKey="agent"
                    series={[{ name: "Avg Latency", color: "violet.5" }]}
                    tooltipProps={{ content: tooltipContent }}
                    yAxisProps={{ tickFormatter: (v: number) => `${v}ms` }}
                    barProps={{ radius: [4, 4, 0, 0] }}
                  />
                </Card.Section>
              </Card>

              <Card withBorder>
                <Card.Section p="16px 20px 0">
                  <Text c="#1D2129" fw={600}>
                    Success Rate by Agent
                  </Text>
                  <Text c="#86909C" size="xs" mt={2}>
                    Percentage of non-error requests per agent
                  </Text>
                </Card.Section>
                <Card.Section p={20}>
                  <BarChart
                    h={200}
                    data={agentStats.map((s) => ({
                      agent: s.domain,
                      "Success Rate": s.count > 0 ? Math.round(((s.count - s.errorCount) / s.count) * 100) : 0,
                    }))}
                    dataKey="agent"
                    series={[{ name: "Success Rate", color: "teal.5" }]}
                    tooltipProps={{ content: tooltipContent }}
                    yAxisProps={{ tickFormatter: (v: number) => `${v}%`, domain: [0, 100] }}
                    barProps={{ radius: [4, 4, 0, 0] }}
                  />
                </Card.Section>
              </Card>
            </Group>
          </Stack>

          <Card w="30%" withBorder>
            <Card.Section p="16px 20px 0">
              <Text c="#1D2129" fw={600}>
                Agent Breakdown
              </Text>
            </Card.Section>
            <Card.Section p={20}>
              <Stack gap={0} style={{ maxHeight: 500, overflowY: "auto" }}>
                {agentStats.map((stat, i) => (
                  <Box key={stat.domain}>
                    {i > 0 && <Divider my={10} />}
                    <Group justify="space-between" wrap="nowrap">
                      <Group gap={8} style={{ flex: 1, minWidth: 0 }}>
                        <Box
                          w={10}
                          h={10}
                          style={{ borderRadius: "50%", backgroundColor: getDomainColor(stat.domain), flexShrink: 0 }}
                        />
                        <Text fw={500} c="#1D2129" size="sm" style={{ textTransform: "capitalize" }}>
                          {stat.domain}
                        </Text>
                      </Group>
                      <Group gap={8} wrap="nowrap">
                        <Text size="sm" c="#1D2129">
                          {stat.count.toLocaleString()}
                        </Text>
                        <Badge color="blue" variant="light" size="sm">
                          {stat.percentage}%
                        </Badge>
                        <Text c="#86909C" size="xs">
                          {stat.avgLatencyMs}ms
                        </Text>
                      </Group>
                    </Group>
                  </Box>
                ))}
                {agentStats.length === 0 && (
                  <Text c="#86909C" size="sm">
                    No agent data available.
                  </Text>
                )}
              </Stack>
            </Card.Section>
          </Card>
        </Group>
      )}

      {activeTab === "Response" && (
        <Stack gap={16}>
          {/* ── Summary row ── */}
          <Group grow>
            {[
              { label: "Min Latency", value: `${minLatencyMs.toLocaleString()} ms` },
              { label: "Avg Latency", value: `${avgLatencyMs.toLocaleString()} ms` },
              { label: "Max Latency", value: `${maxLatencyMs.toLocaleString()} ms` },
            ].map((s) => (
              <Card key={s.label} withBorder>
                <Card.Section p={20}>
                  <Stack gap={8}>
                    <Text c="#86909C" size="sm">
                      {s.label}
                    </Text>
                    <Text fz={24} fw={600} c="#1D2129">
                      {s.value}
                    </Text>
                  </Stack>
                </Card.Section>
              </Card>
            ))}
          </Group>

          {/* ── Trend + Distribution ── */}
          <Group gap={16} align="stretch">
            <Card withBorder flex={2}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Response Time Trend
                </Text>
                <Text c="#86909C" size="xs" mt={2}>
                  Hourly average latency per channel — Today (ms)
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                {latencyTrend.length > 0 ? (
                  <LineChart
                    h={240}
                    data={latencyTrend}
                    dataKey="date"
                    series={chartSeries}
                    curveType="monotone"
                    dotProps={{ r: 0, strokeWidth: 0 }}
                    activeDotProps={{ r: 5, strokeWidth: 2 }}
                    tooltipProps={{ content: tooltipContent }}
                    yAxisProps={{ tickFormatter: (v: number) => `${v}ms` }}
                    withLegend={false}
                  />
                ) : (
                  <Text c="#86909C" size="sm" ta="center" py="xl">
                    No latency data available.
                  </Text>
                )}
              </Card.Section>
            </Card>

            <Card withBorder flex={1}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Response Time Distribution
                </Text>
                <Text c="#86909C" size="xs" mt={2}>
                  Number of requests per latency range
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <BarChart
                  h={240}
                  data={latencyDistribution}
                  dataKey="range"
                  series={chartSeries}
                  tooltipProps={{ content: tooltipContent }}
                  barProps={{ radius: [4, 4, 0, 0] }}
                />
              </Card.Section>
            </Card>
          </Group>
        </Stack>
      )}

      {activeTab === "Tool Calls" && (
        <Stack gap={16}>
          {/* ── Summary cards ── */}
          <Group grow>
            {[
              { label: "Total Tool Calls", value: totalToolCalls.toLocaleString() },
              { label: "Unique Tools", value: toolStats.length.toString() },
              { label: "Requests Using Tools", value: tracesWithTools.toLocaleString() },
              { label: "Avg Tools / Request", value: avgToolsPerRequest.toFixed(1) },
            ].map((s) => (
              <Card key={s.label} withBorder>
                <Card.Section p={20}>
                  <Stack gap={8}>
                    <Text c="#86909C" size="sm">
                      {s.label}
                    </Text>
                    <Text fz={24} fw={600} c="#1D2129">
                      {s.value}
                    </Text>
                  </Stack>
                </Card.Section>
              </Card>
            ))}
          </Group>

          {/* ── Bar chart + Breakdown ── */}
          <Group gap={16} align="stretch">
            <Card withBorder flex={2}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Tool Usage Frequency
                </Text>
                <Text c="#86909C" size="xs" mt={2}>
                  Estimated call count per tool
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                {toolChartData.length > 0 ? (
                  <BarChart
                    h={200}
                    data={toolChartData}
                    dataKey="tool"
                    series={chartSeries}
                    tooltipProps={{ content: tooltipContent }}
                    barProps={{ radius: [4, 4, 0, 0] }}
                  />
                ) : (
                  <Text c="#86909C" size="sm" ta="center" py="xl">
                    No tool data available.
                  </Text>
                )}
              </Card.Section>
            </Card>

            <Card withBorder flex={1}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Tool Breakdown
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <Stack gap={0} style={{ maxHeight: 350, overflowY: "auto" }}>
                  {toolStats.length === 0 && (
                    <Text c="#86909C" size="sm">
                      No tool data available.
                    </Text>
                  )}
                  {toolStats.map((stat, i) => (
                    <Box key={stat.tool}>
                      {i > 0 && <Divider my={10} />}
                      <Group justify="space-between" wrap="nowrap">
                        <Text
                          fw={500}
                          c="#1D2129"
                          size="sm"
                          style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {stat.tool}
                        </Text>
                        <Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
                          <Text size="sm" c="#1D2129">
                            {stat.count.toLocaleString()}
                          </Text>
                          <Badge color="violet" variant="light" size="sm">
                            {stat.percentage}%
                          </Badge>
                        </Group>
                      </Group>
                      <Progress mt={6} value={stat.percentage} color="violet.4" size="xs" radius="xl" />
                    </Box>
                  ))}
                </Stack>
              </Card.Section>
            </Card>
          </Group>
        </Stack>
      )}

      {activeTab === "Usage" && (
        <Stack gap={16}>
          {/* ── Summary KPIs ── */}
          <Group grow>
            {[
              { label: "Total Tokens", value: totalTokens.toLocaleString() },
              { label: "Input Tokens", value: totalInputTokens.toLocaleString() },
              { label: "Output Tokens", value: totalOutputTokens.toLocaleString() },
            ].map((s) => (
              <Card key={s.label} withBorder>
                <Card.Section p={20}>
                  <Stack gap={8}>
                    <Text c="#86909C" size="sm">
                      {s.label}
                    </Text>
                    <Text fz={24} fw={600} c="#1D2129">
                      {s.value}
                    </Text>
                  </Stack>
                </Card.Section>
              </Card>
            ))}
            <Card withBorder>
              <Card.Section p={20}>
                <Stack gap={8}>
                  <Text c="#86909C" size="sm">
                    Estimated Cost
                  </Text>
                  {hasCostData ? (
                    <Text fz={24} fw={600} c="#1D2129">
                      ${totalCost.toFixed(4)}
                    </Text>
                  ) : (
                    <Text fz={13} c="#86909C">
                      Configure model pricing in Langfuse
                    </Text>
                  )}
                </Stack>
              </Card.Section>
            </Card>
          </Group>

          {/* ── Token trend + Model breakdown ── */}
          <Group gap={16} align="stretch">
            <Card withBorder flex={2}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Token Consumption Trend
                </Text>
                <Text c="#86909C" size="xs" mt={2}>
                  Daily total token usage — last 30 days
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                {tokenTrend.some((r) => r.tokens > 0) ? (
                  <LineChart
                    h={240}
                    data={tokenTrend}
                    dataKey="date"
                    series={[{ name: "tokens", color: "#4E6AFF" }]}
                    curveType="monotone"
                    dotProps={{ r: 0, strokeWidth: 0 }}
                    activeDotProps={{ r: 5, strokeWidth: 2 }}
                    xAxisProps={xAxisProps}
                    tooltipProps={{ content: tooltipContent }}
                    yAxisProps={{ tickFormatter: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}K` : `${v}`) }}
                    withLegend={false}
                  />
                ) : (
                  <Text c="#86909C" size="sm" ta="center" py="xl">
                    No token data available.
                  </Text>
                )}
              </Card.Section>
            </Card>

            <Card withBorder flex={1}>
              <Card.Section p="16px 20px 0">
                <Text c="#1D2129" fw={600}>
                  Model Breakdown
                </Text>
                <Text c="#86909C" size="xs" mt={2}>
                  Share of total token usage per model
                </Text>
              </Card.Section>
              <Card.Section p={20}>
                <Stack gap={0}>
                  {modelUsage.length === 0 && (
                    <Text c="#86909C" size="sm">
                      No model data available.
                    </Text>
                  )}
                  {modelUsage.map((stat, i) => (
                    <Box key={stat.model}>
                      {i > 0 && <Divider my={10} />}
                      <Group justify="space-between" wrap="nowrap">
                        <Group gap={8} style={{ flex: 1, minWidth: 0 }}>
                          <Box
                            w={10}
                            h={10}
                            style={{ borderRadius: "50%", backgroundColor: getModelColor(i), flexShrink: 0 }}
                          />
                          <Text
                            fw={500}
                            c="#1D2129"
                            size="sm"
                            style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          >
                            {stat.model || "Unknown"}
                          </Text>
                        </Group>
                        <Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
                          <Text size="sm" c="#1D2129">
                            {stat.totalTokens >= 1000 ? `${(stat.totalTokens / 1000).toFixed(1)}K` : stat.totalTokens}
                          </Text>
                          <Badge color="indigo" variant="light" size="sm">
                            {stat.percentage}%
                          </Badge>
                        </Group>
                      </Group>
                      <Progress mt={6} value={stat.percentage} color="indigo.4" size="xs" radius="xl" />
                    </Box>
                  ))}
                </Stack>
              </Card.Section>
            </Card>
          </Group>

          {/* ── Per-model detail table ── */}
          <Card withBorder>
            <Card.Section p="16px 20px 0">
              <Text c="#1D2129" fw={600}>
                Model Cost Details
              </Text>
              <Text c="#86909C" size="xs" mt={2}>
                Token consumption and estimated cost per model
              </Text>
            </Card.Section>
            <Card.Section p={20}>
              {modelUsage.length === 0 ? (
                <Text c="#86909C" size="sm">
                  No model data available.
                </Text>
              ) : (
                <Stack gap={0}>
                  <Group px={8} py={8} style={{ borderBottom: "1px solid #F2F3F5" }}>
                    <Text size="xs" c="#86909C" fw={600} style={{ flex: 2 }}>
                      Model
                    </Text>
                    <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                      Calls
                    </Text>
                    <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                      Input Tokens
                    </Text>
                    <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                      Output Tokens
                    </Text>
                    <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                      Total Tokens
                    </Text>
                    {hasCostData && (
                      <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                        Cost
                      </Text>
                    )}
                    {hasCostData && (
                      <Text size="xs" c="#86909C" fw={600} ta="right" style={{ flex: 1 }}>
                        Avg / Conv
                      </Text>
                    )}
                  </Group>
                  {modelUsage.map((stat, i) => (
                    <Group
                      key={stat.model}
                      px={8}
                      py={10}
                      style={{
                        backgroundColor: i % 2 === 0 ? "#F9FAFB" : "white",
                        borderRadius: i % 2 === 0 ? 4 : 0,
                      }}
                    >
                      <Group gap={8} style={{ flex: 2, minWidth: 0 }}>
                        <Box
                          w={8}
                          h={8}
                          style={{ borderRadius: "50%", backgroundColor: getModelColor(i), flexShrink: 0 }}
                        />
                        <Text
                          size="sm"
                          c="#1D2129"
                          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {stat.model || "Unknown"}
                        </Text>
                      </Group>
                      <Text size="sm" c="#1D2129" ta="right" style={{ flex: 1 }}>
                        {stat.observations.toLocaleString()}
                      </Text>
                      <Text size="sm" c="#1D2129" ta="right" style={{ flex: 1 }}>
                        {stat.inputTokens.toLocaleString()}
                      </Text>
                      <Text size="sm" c="#1D2129" ta="right" style={{ flex: 1 }}>
                        {stat.outputTokens.toLocaleString()}
                      </Text>
                      <Text size="sm" c="#1D2129" ta="right" style={{ flex: 1 }}>
                        {stat.totalTokens.toLocaleString()}
                      </Text>
                      {hasCostData && (
                        <Text size="sm" c="#1D2129" ta="right" style={{ flex: 1 }}>
                          ${stat.totalCost.toFixed(4)}
                        </Text>
                      )}
                      {hasCostData && (
                        <Text size="sm" c="#86909C" ta="right" style={{ flex: 1 }}>
                          ${totalRequests > 0 ? (stat.totalCost / totalRequests).toFixed(6) : "0.000000"}
                        </Text>
                      )}
                    </Group>
                  ))}
                </Stack>
              )}
            </Card.Section>
          </Card>

          {/* ── Per-conversation summary ── */}
          <Group grow>
            <Card withBorder>
              <Card.Section p={20}>
                <Stack gap={8}>
                  <Text c="#86909C" size="sm">
                    Avg Tokens / Conversation
                  </Text>
                  <Text fz={24} fw={600} c="#1D2129">
                    {avgTokensPerConversation.toLocaleString()}
                  </Text>
                </Stack>
              </Card.Section>
            </Card>
            {hasCostData && (
              <Card withBorder>
                <Card.Section p={20}>
                  <Stack gap={8}>
                    <Text c="#86909C" size="sm">
                      Avg Cost / Conversation
                    </Text>
                    <Text fz={24} fw={600} c="#1D2129">
                      ${avgCostPerConversation.toFixed(6)}
                    </Text>
                  </Stack>
                </Card.Section>
              </Card>
            )}
            <Card withBorder>
              <Card.Section p={20}>
                <Stack gap={8}>
                  <Text c="#86909C" size="sm">
                    Models Used
                  </Text>
                  <Text fz={24} fw={600} c="#1D2129">
                    {modelUsage.length}
                  </Text>
                </Stack>
              </Card.Section>
            </Card>
            <Card withBorder>
              <Card.Section p={20}>
                <Stack gap={8}>
                  <Text c="#86909C" size="sm">
                    Total Conversations
                  </Text>
                  <Text fz={24} fw={600} c="#1D2129">
                    {totalRequests.toLocaleString()}
                  </Text>
                </Stack>
              </Card.Section>
            </Card>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

// ─── Data fetching ─────────────────────────────────────────────────────────────

export const getServerSideProps: GetServerSideProps<DashboardProps> = async () => {
  try {
    const fromTimestamp = fromDaysAgo(30);
    const toTimestamp = new Date().toISOString();

    // Build metrics query for daily chart data
    const dailyQuery = JSON.stringify({
      view: "traces",
      metrics: [{ measure: "count", aggregation: "count" }],
      dimensions: [],
      filters: [],
      timeDimension: { granularity: "day" },
      fromTimestamp,
      toTimestamp,
      orderBy: [{ field: "time_dimension", direction: "asc" }],
    });

    const obsFrom = encodeURIComponent(fromTimestamp);

    // Fetch daily metrics + 3 pages of traces + 2 pages of GENERATION observations concurrently
    const [dailyMetrics, page1, page2, page3, obsPage1, obsPage2] = await Promise.all([
      langfuseFetch<any>(`/metrics?query=${encodeURIComponent(dailyQuery)}`),
      langfuseFetch<any>("/traces?limit=100&page=1"),
      langfuseFetch<any>("/traces?limit=100&page=2"),
      langfuseFetch<any>("/traces?limit=100&page=3"),
      langfuseFetch<any>(`/observations?type=GENERATION&limit=100&page=1&fromStartTime=${obsFrom}`).catch(() => ({
        data: [],
        meta: {},
      })),
      langfuseFetch<any>(`/observations?type=GENERATION&limit=100&page=2&fromStartTime=${obsFrom}`).catch(() => ({
        data: [],
        meta: {},
      })),
    ]);

    const totalRequests: number = page1.meta?.totalItems ?? 0;

    // ── Sample traces to determine channel / blocked / error distribution ──
    const sample: any[] = [...(page1.data ?? []), ...(page2.data ?? []), ...(page3.data ?? [])];

    let chatSample = 0,
      voiceSample = 0,
      callSample = 0;
    let blockedSample = 0,
      errorSample = 0;
    let totalToolCallsSample = 0;
    let tracesWithToolsSample = 0;

    // ── Channel key helper ─────────────────────────────────────────────────
    function chKey(trace: any): "Botim AI chat" | "Botim AI voice" | "600 Call" {
      const ch = (trace?.input?.metadata?.input_channel ?? "").toLowerCase().trim();
      if (ch === "voice") return "Botim AI voice";
      if (ch === "call" || ch === "600call" || ch === "600 call") return "600 Call";
      return "Botim AI chat";
    }

    type ChMap = { "Botim AI chat": number; "Botim AI voice": number; "600 Call": number };

    // per-hour per-channel latency arrays (today only, for the trend chart)
    const hourChLat: Record<string, { "Botim AI chat": number[]; "Botim AI voice": number[]; "600 Call": number[] }> =
      {};
    const todayStr = new Date().toDateString();
    // per-domain per-channel counts (sample)
    const domainChCount: Record<string, ChMap & { latencies: number[]; errors: number }> = {};
    // per-tool per-channel counts (sample)
    const toolChCount: Record<string, ChMap> = {};

    for (const trace of sample) {
      const ch = chKey(trace);
      const channel = (trace?.input?.metadata?.input_channel ?? "").toLowerCase().trim();

      // existing channel counters
      if (channel === "voice") voiceSample++;
      else if (channel === "call" || channel === "600call" || channel === "600 call") callSample++;
      else chatSample++;

      // hour-channel latency (today's traces only)
      if (
        typeof trace.latency === "number" &&
        trace.latency > 0 &&
        new Date(trace.timestamp).toDateString() === todayStr
      ) {
        const hour = String(new Date(trace.timestamp).getHours()).padStart(2, "0") + ":00";
        if (!hourChLat[hour]) hourChLat[hour] = { "Botim AI chat": [], "Botim AI voice": [], "600 Call": [] };
        hourChLat[hour][ch].push(trace.latency * 1000);
      }

      // domain-channel
      try {
        const out = typeof trace.output === "string" ? JSON.parse(trace.output) : trace.output;
        const domain: string = (out?.current_domain ?? "unknown").toLowerCase().trim();
        if (!domainChCount[domain])
          domainChCount[domain] = {
            "Botim AI chat": 0,
            "Botim AI voice": 0,
            "600 Call": 0,
            latencies: [],
            errors: 0,
          };
        domainChCount[domain][ch]++;
        if (typeof trace.latency === "number" && trace.latency > 0)
          domainChCount[domain].latencies.push(trace.latency * 1000);
        if (trace.level === "ERROR") domainChCount[domain].errors++;

        // guardrail
        if (out?.guardrail_result?.result === "blocked") blockedSample++;

        // tools
        const tools: string[] = Array.isArray(out?.tools_used) ? out.tools_used : [];
        if (tools.length > 0) tracesWithToolsSample++;
        for (const t of tools) {
          const name = String(t).trim();
          if (!toolChCount[name]) toolChCount[name] = { "Botim AI chat": 0, "Botim AI voice": 0, "600 Call": 0 };
          toolChCount[name][ch]++;
          totalToolCallsSample++;
        }
      } catch {}

      if (trace.level === "ERROR") errorSample++;
    }

    const sampleSize = sample.length || 1;
    const chatRatio = chatSample / sampleSize;
    const voiceRatio = voiceSample / sampleSize;
    const callRatio = callSample / sampleSize;

    const chatTotal = Math.round(chatRatio * totalRequests);
    const voiceTotal = Math.round(voiceRatio * totalRequests);
    const callTotal = Math.round(callRatio * totalRequests);
    const blocked = Math.round((blockedSample / sampleSize) * totalRequests);
    const passed = Math.max(0, totalRequests - blocked);

    // ── Latency from sample ────────────────────────────────────────────────
    const latencies = sample
      .map((t: any) => t.latency)
      .filter((l: any): l is number => typeof l === "number" && l > 0);
    const avgLatencyMs = latencies.length
      ? Math.round((latencies.reduce((s, l) => s + l, 0) / latencies.length) * 1000)
      : 0;

    // ── Daily chart data: apply channel ratios to each day's total ─────────
    const sortedDaily: any[] = (dailyMetrics.data ?? []).sort((a: any, b: any) =>
      String(a.time_dimension).localeCompare(String(b.time_dimension))
    );

    const chartData: ChartRow[] = sortedDaily.map((d: any) => {
      const total = Number(d.count_count ?? 0);
      return {
        date: toDMY(String(d.time_dimension)),
        "Botim AI chat": Math.round(chatRatio * total),
        "Botim AI voice": Math.round(voiceRatio * total),
        "600 Call": Math.round(callRatio * total),
      };
    });

    // ── Trend: second half vs first half of daily window ──────────────────
    const trendCalc = (ratio: number): number => {
      if (!sortedDaily.length) return 0;
      const mid = Math.floor(sortedDaily.length / 2);
      const first = sortedDaily.slice(0, mid).reduce((s, d) => s + Number(d.count_count ?? 0), 0) * ratio;
      const second = sortedDaily.slice(mid).reduce((s, d) => s + Number(d.count_count ?? 0), 0) * ratio;
      return first === 0 ? 0 : ((second - first) / first) * 100;
    };

    // ── Success Rate ───────────────────────────────────────────────────────
    const channelGrandTotal = chatTotal + voiceTotal + callTotal || 1;
    const successRate = {
      total: passed,
      chat: Math.round((chatTotal / channelGrandTotal) * passed),
      voice: Math.round((voiceTotal / channelGrandTotal) * passed),
      call: Math.round((callTotal / channelGrandTotal) * passed),
    };

    // ── Error Count ────────────────────────────────────────────────────────
    const errorTotal = Math.round((errorSample / sampleSize) * totalRequests);
    const errorCount = {
      total: errorTotal,
      chat: Math.round(chatRatio * errorTotal),
      voice: Math.round(voiceRatio * errorTotal),
      call: Math.round(callRatio * errorTotal),
    };

    // ── Build outputs from cross-tabulation ────────────────────────────────
    const avgl = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);

    const currentHour = new Date().getHours();
    const latencyTrend: LatencyTrendRow[] = Array.from({ length: currentHour + 1 }, (_, i) => {
      const hour = String(i).padStart(2, "0") + ":00";
      const ch = hourChLat[hour];
      return {
        date: hour,
        "Botim AI chat": ch ? avgl(ch["Botim AI chat"]) : 0,
        "Botim AI voice": ch ? avgl(ch["Botim AI voice"]) : 0,
        "600 Call": ch ? avgl(ch["600 Call"]) : 0,
      };
    });

    const agentStats: AgentStat[] = Object.entries(domainChCount)
      .map(([domain, s]) => {
        const sampleCount = s["Botim AI chat"] + s["Botim AI voice"] + s["600 Call"];
        return {
          domain,
          count: Math.round((sampleCount / sampleSize) * totalRequests),
          percentage: Math.round((sampleCount / sampleSize) * 100),
          avgLatencyMs: avgl(s.latencies),
          errorCount: Math.round((s.errors / sampleSize) * totalRequests),
        };
      })
      .sort((a, b) => b.count - a.count);

    const agentChartData = Object.entries(domainChCount)
      .map(([agent, s]) => ({
        agent,
        "Botim AI chat": Math.round((s["Botim AI chat"] / sampleSize) * totalRequests),
        "Botim AI voice": Math.round((s["Botim AI voice"] / sampleSize) * totalRequests),
        "600 Call": Math.round((s["600 Call"] / sampleSize) * totalRequests),
      }))
      .sort(
        (a, b) =>
          b["Botim AI chat"] +
          b["Botim AI voice"] +
          b["600 Call"] -
          (a["Botim AI chat"] + a["Botim AI voice"] + a["600 Call"])
      );

    const totalToolCalls = Math.round((totalToolCallsSample / sampleSize) * totalRequests);
    const tracesWithTools = Math.round((tracesWithToolsSample / sampleSize) * totalRequests);
    const avgToolsPerRequest =
      tracesWithToolsSample > 0 ? Math.round((totalToolCallsSample / tracesWithToolsSample) * 10) / 10 : 0;

    const toolStats: ToolStat[] = Object.entries(toolChCount)
      .map(([tool, ch]) => {
        const sampleCount = ch["Botim AI chat"] + ch["Botim AI voice"] + ch["600 Call"];
        return {
          tool,
          count: Math.round((sampleCount / sampleSize) * totalRequests),
          percentage: Math.round((sampleCount / (totalToolCallsSample || 1)) * 100),
        };
      })
      .sort((a, b) => b.count - a.count);

    const toolChartData = Object.entries(toolChCount)
      .map(([tool, ch]) => ({
        tool,
        "Botim AI chat": Math.round((ch["Botim AI chat"] / sampleSize) * totalRequests),
        "Botim AI voice": Math.round((ch["Botim AI voice"] / sampleSize) * totalRequests),
        "600 Call": Math.round((ch["600 Call"] / sampleSize) * totalRequests),
      }))
      .sort(
        (a, b) =>
          b["Botim AI chat"] +
          b["Botim AI voice"] +
          b["600 Call"] -
          (a["Botim AI chat"] + a["Botim AI voice"] + a["600 Call"])
      );

    // ── Latency distribution (buckets) ─────────────────────────────────────
    const BUCKETS = [
      { range: "0–1s", min: 0, max: 1 },
      { range: "1–2s", min: 1, max: 2 },
      { range: "2–3s", min: 2, max: 3 },
      { range: "3–4s", min: 3, max: 4 },
      { range: "4s+", min: 4, max: Infinity },
    ];
    const bucketCounts = BUCKETS.map((b) => ({ range: b.range, chat: 0, voice: 0, call: 0, min: b.min, max: b.max }));
    for (const trace of sample) {
      const lat = typeof trace.latency === "number" ? trace.latency : -1;
      if (lat <= 0) continue;
      const idx = bucketCounts.findIndex((b) => lat >= b.min && lat < b.max);
      if (idx !== -1) {
        const ch = chKey(trace);
        if (ch === "Botim AI chat") bucketCounts[idx].chat++;
        else if (ch === "Botim AI voice") bucketCounts[idx].voice++;
        else bucketCounts[idx].call++;
      }
    }
    const latencyDistribution: LatencyBucket[] = bucketCounts.map((b) => ({
      range: b.range,
      "Botim AI chat": Math.round((b.chat / sampleSize) * totalRequests),
      "Botim AI voice": Math.round((b.voice / sampleSize) * totalRequests),
      "600 Call": Math.round((b.call / sampleSize) * totalRequests),
    }));

    const minLatencyMs = latencies.length ? Math.round(Math.min(...latencies) * 1000) : 0;
    const maxLatencyMs = latencies.length ? Math.round(Math.max(...latencies) * 1000) : 0;

    // ── Build model map + aggregate totals from GENERATION observations ──────
    const obsSample = [...(obsPage1.data ?? []), ...(obsPage2.data ?? [])];
    const totalObs = Number(obsPage1.meta?.totalItems ?? 0);
    const obsSampleSize = obsSample.length || 1;
    const obsScale = totalObs > obsSampleSize ? totalObs / obsSampleSize : 1;

    type ModelAcc = {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      inputCost: number;
      outputCost: number;
      observations: number;
    };
    const modelMap: Record<string, ModelAcc> = {};
    let inputTokensSample = 0,
      outputTokensSample = 0,
      totalTokensSample = 0,
      totalCostSample = 0;

    for (const obs of obsSample) {
      const model = String(obs.model ?? "Unknown");
      const inp = Number(obs.usage?.input ?? obs.promptTokens ?? 0);
      const out = Number(obs.usage?.output ?? obs.completionTokens ?? 0);
      const tot = Number(obs.usage?.total ?? obs.totalTokens ?? 0) || inp + out;
      const inCost = Number(obs.calculatedInputCost ?? 0);
      const outCost = Number(obs.calculatedOutputCost ?? 0);

      inputTokensSample += inp;
      outputTokensSample += out;
      totalTokensSample += tot;
      totalCostSample += Number(obs.calculatedTotalCost ?? inCost + outCost);

      if (!modelMap[model])
        modelMap[model] = {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          inputCost: 0,
          outputCost: 0,
          observations: 0,
        };
      modelMap[model].inputTokens += inp;
      modelMap[model].outputTokens += out;
      modelMap[model].totalTokens += tot;
      modelMap[model].inputCost += inCost;
      modelMap[model].outputCost += outCost;
      modelMap[model].observations++;
    }

    const rawModels = Object.entries(modelMap)
      .map(([model, s]) => ({
        model,
        inputTokens: Math.round(s.inputTokens * obsScale),
        outputTokens: Math.round(s.outputTokens * obsScale),
        totalTokens: Math.round(s.totalTokens * obsScale),
        inputCost: s.inputCost * obsScale,
        outputCost: s.outputCost * obsScale,
        totalCost: (s.inputCost + s.outputCost) * obsScale,
        percentage: 0,
        observations: Math.round(s.observations * obsScale),
      }))
      .sort((a, b) => b.totalTokens - a.totalTokens);

    const obsTokensTotal = rawModels.reduce((s, m) => s + m.totalTokens, 0);
    const modelUsage: ModelUsageStat[] = rawModels.map((m) => ({
      ...m,
      percentage: obsTokensTotal > 0 ? Math.round((m.totalTokens / obsTokensTotal) * 100) : 0,
    }));

    // ── Aggregate totals from obs sample ──────────────────────────────────
    const totalInputTokens = Math.round(inputTokensSample * obsScale);
    const totalOutputTokens = Math.round(outputTokensSample * obsScale);
    const totalTokens = Math.round(totalTokensSample * obsScale);
    const totalCost = totalCostSample * obsScale;
    const hasCostData = totalCost > 0;

    // ── Token trend: distribute total tokens proportionally by daily counts ─
    const avgTokensPerReq = totalRequests > 0 ? totalTokens / totalRequests : 0;
    const tokenTrend: TokenTrendRow[] = sortedDaily.map((d: any) => ({
      date: toDMY(String(d.time_dimension)),
      tokens: Math.round(Number(d.count_count ?? 0) * avgTokensPerReq),
    }));

    const avgTokensPerConversation = totalRequests > 0 ? Math.round(totalTokens / totalRequests) : 0;
    const avgCostPerConversation = totalRequests > 0 ? totalCost / totalRequests : 0;

    return {
      props: {
        totalRequests,
        blocked,
        passed,
        avgLatencyMs,
        chartData,
        channels: {
          chat: { total: chatTotal, trend: trendCalc(chatRatio) },
          voice: { total: voiceTotal, trend: trendCalc(voiceRatio) },
          call: { total: callTotal, trend: trendCalc(callRatio) },
        },
        successRate,
        errorCount,
        agentStats,
        agentChartData,
        latencyTrend,
        latencyDistribution,
        minLatencyMs,
        maxLatencyMs,
        toolStats,
        totalToolCalls,
        tracesWithTools,
        avgToolsPerRequest,
        toolChartData,
        modelUsage,
        tokenTrend,
        totalInputTokens,
        totalOutputTokens,
        totalTokens,
        totalCost,
        avgTokensPerConversation,
        avgCostPerConversation,
        hasCostData,
      },
    };
  } catch (err) {
    console.error("Langfuse fetch error:", err);
    return {
      props: {
        totalRequests: 0,
        blocked: 0,
        passed: 0,
        avgLatencyMs: 0,
        chartData: [],
        channels: {
          chat: { total: 0, trend: 0 },
          voice: { total: 0, trend: 0 },
          call: { total: 0, trend: 0 },
        },
        successRate: { total: 0, chat: 0, voice: 0, call: 0 },
        errorCount: { total: 0, chat: 0, voice: 0, call: 0 },
        agentStats: [],
        agentChartData: [],
        latencyTrend: [],
        latencyDistribution: [],
        minLatencyMs: 0,
        maxLatencyMs: 0,
        toolStats: [],
        totalToolCalls: 0,
        tracesWithTools: 0,
        avgToolsPerRequest: 0,
        toolChartData: [],
        modelUsage: [],
        tokenTrend: [],
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalTokens: 0,
        totalCost: 0,
        avgTokensPerConversation: 0,
        avgCostPerConversation: 0,
        hasCostData: false,
      },
    };
  }
};
