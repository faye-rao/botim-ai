import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import {
  Button,
  Card,
  Group,
  Loader,
  Pagination,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { BarChart, DonutChart } from "@mantine/charts";
import { DatePickerInput } from "@mantine/dates";
import dayjs from "dayjs";
import { CategoryBadge, LayerBadge, ReviewDecisionBadge, RuntimeActionBadge } from "../../components/gras/Badges";
import { absoluteTime, truncate } from "../../components/gras/utils";
import {
  type AlertAggregateResponse,
  type AlertListResponse,
  type Category,
  type Layer,
  type ReviewDecision,
  type ReviewStatus,
  getAlertAggregate,
  listAlerts,
} from "../../lib/gras";

const CATEGORY_OPTIONS: Category[] = [
  "Prompt Injection",
  "Jailbreak",
  "SQL Injection",
  "Role Hijacking",
  "Profanity",
  "Harmful Content",
  "Enterprise Safety",
  "Policy Puppetry",
  "Indirect Injection",
  "Internal Extraction",
  "Execution Bait",
  "Mixed Intent",
  "Memory Poisoning",
  "Length/Flooding",
  "Input Quality",
];
const LAYER_OPTIONS: Layer[] = ["L1", "L2"];
const REVIEW_STATUS_OPTIONS: ReviewStatus[] = ["Pending", "Reviewed"];
const REVIEW_DECISION_OPTIONS: ReviewDecision[] = ["Confirmed Risk", "False Positive", "Awaiting Review"];

const PAGE_SIZE_OPTIONS = [
  { value: "10", label: "10 / page" },
  { value: "20", label: "20 / page" },
  { value: "50", label: "50 / page" },
];

// ── Aggregate chart colors ────────────────────────────────────────────────────

const CHART_COLORS = ["#011ee6", "#6d7cff", "#0091ff", "#30d158", "#ff9230", "#ff4245", "#f7ba1e", "#00dac3"];

const DECISION_COLORS: Record<string, string> = {
  "Confirmed Risk": "#ff4245",
  "False Positive": "#86909c",
  "Awaiting Review": "#ff9230",
};

function toChartData(slices: AlertAggregateResponse["by_rule"], colorMap?: Record<string, string>) {
  return slices.map((s, i) => ({
    name: s.name,
    value: s.count,
    color: colorMap?.[s.name] ?? CHART_COLORS[i % CHART_COLORS.length],
  }));
}

function AggregateCharts({ agg }: { agg: AlertAggregateResponse }) {
  const charts: { title: string; data: ReturnType<typeof toChartData> }[] = [
    { title: "By Rule", data: toChartData(agg.by_rule) },
    { title: "By Category", data: toChartData(agg.by_category) },
    { title: "By Decision", data: toChartData(agg.by_decision, DECISION_COLORS) },
  ];
  const dailyData = agg.daily.map((d) => ({
    date: dayjs(d.date).format("MM-DD"),
    Sessions: d.sessions,
    Alerts: d.alerts,
  }));
  const dailyHasData = agg.daily.some((d) => d.sessions > 0 || d.alerts > 0);
  return (
    <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
      <div style={{ padding: "14px 20px", borderBottom: "1px solid #f2f3f5" }}>
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Alert Distribution</Text>
      </div>
      <div style={{ display: "flex", alignItems: "stretch" }}>
        {/* Daily Volume bar chart */}
        <div
          style={{
            flex: 1.4,
            minWidth: 0,
            padding: "20px 24px",
            borderRight: "1px solid #f2f3f5",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: 600, color: "#1d2129" }}>
            Daily Volume{agg.daily.length > 0 ? ` · ${agg.daily.length} day${agg.daily.length === 1 ? "" : "s"}` : ""}
          </Text>
          {dailyHasData ? (
            <BarChart
              h={240}
              data={dailyData}
              dataKey="date"
              series={[
                { name: "Sessions", color: "#0091ff" },
                { name: "Alerts", color: "#ff4245" },
              ]}
              withTooltip
              withLegend
              legendProps={{ verticalAlign: "top", height: 32 }}
              tickLine="x"
              gridAxis="y"
              barProps={{ maxBarSize: 26, radius: 2 }}
              barChartProps={{ barGap: 4, barCategoryGap: "30%" }}
            />
          ) : (
            <Text style={{ fontSize: 12, color: "#86909c", textAlign: "center", padding: "32px 0" }}>
              No alerts in this window
            </Text>
          )}
        </div>

        {/* 3 donut charts */}
        {charts.map(({ title, data }, idx) => (
          <div
            key={title}
            style={{
              flex: 1,
              minWidth: 0,
              padding: "20px 20px",
              borderRight: idx < charts.length - 1 ? "1px solid #f2f3f5" : undefined,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 14,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: 600, color: "#1d2129", alignSelf: "flex-start" }}>{title}</Text>
            {data.length > 0 ? (
              <>
                <DonutChart data={data} size={140} thickness={28} withTooltip tooltipDataSource="segment" />
                <div
                  style={{
                    width: "100%",
                    display: "grid",
                    gridTemplateColumns: "1fr",
                    gap: "5px 20px",
                  }}
                >
                  {(() => {
                    const total = data.reduce((s, d) => s + d.value, 0);
                    return data.map((d) => (
                      <div key={d.name} style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                        <div style={{ width: 10, height: 10, borderRadius: 2, background: d.color, flexShrink: 0 }} />
                        <Text
                          style={{
                            fontSize: 12,
                            color: "#4e5969",
                            flex: 1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {d.name}
                        </Text>
                        <Text style={{ fontSize: 12, color: "#86909c", fontWeight: 500, flexShrink: 0 }}>
                          {total > 0 ? `${Math.round((d.value / total) * 100)}%` : "0%"}
                        </Text>
                      </div>
                    ));
                  })()}
                </div>
              </>
            ) : (
              <Text style={{ fontSize: 12, color: "#86909c" }}>No data</Text>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AlertsPage() {
  const router = useRouter();
  const [data, setData] = useState<AlertListResponse | null>(null);
  const [agg, setAgg] = useState<AlertAggregateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Committed filters from URL.
  const ruleIdFilter = (router.query.rule_id as string | undefined) ?? "";
  const sessionIdFilter = (router.query.session_id as string | undefined) ?? "";
  const userIdFilter = (router.query.user_id as string | undefined) ?? "";
  const category = (router.query.category as Category | undefined) ?? undefined;
  const layer = (router.query.layer as Layer | undefined) ?? undefined;
  const reviewStatus = (router.query.review_status as ReviewStatus | undefined) ?? undefined;
  const reviewDecision = (router.query.review_decision as ReviewDecision | undefined) ?? undefined;
  const dateFrom = (router.query.from as string | undefined) ?? "";
  const dateTo = (router.query.to as string | undefined) ?? "";
  const page = parseInt((router.query.page as string | undefined) ?? "1", 10) || 1;
  const pageSize = parseInt((router.query.page_size as string | undefined) ?? "10", 10) || 10;

  // Draft state — local until Search is clicked.
  const [draftRuleId, setDraftRuleId] = useState(ruleIdFilter);
  const [draftSessionId, setDraftSessionId] = useState(sessionIdFilter);
  const [draftUserId, setDraftUserId] = useState(userIdFilter);
  const [draftCategory, setDraftCategory] = useState<Category | null>(category ?? null);
  const [draftLayer, setDraftLayer] = useState<Layer | null>(layer ?? null);
  const [draftReviewStatus, setDraftReviewStatus] = useState<ReviewStatus | null>(reviewStatus ?? null);
  const [draftReviewDecision, setDraftReviewDecision] = useState<ReviewDecision | null>(reviewDecision ?? null);
  const [draftDateFrom, setDraftDateFrom] = useState(dateFrom);
  const [draftDateTo, setDraftDateTo] = useState(dateTo);

  useEffect(() => {
    if (!router.isReady) return;
    setDraftRuleId(ruleIdFilter);
    setDraftSessionId(sessionIdFilter);
    setDraftUserId(userIdFilter);
    setDraftCategory(category ?? null);
    setDraftLayer(layer ?? null);
    setDraftReviewStatus(reviewStatus ?? null);
    setDraftReviewDecision(reviewDecision ?? null);
    setDraftDateFrom(dateFrom);
    setDraftDateTo(dateTo);
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!router.isReady) return;
    setLoading(true);
    setError(null);
    const filterParams = {
      rule_id: ruleIdFilter || undefined,
      session_id: sessionIdFilter || undefined,
      user_id: userIdFilter || undefined,
      category,
      layer,
      review_status: reviewStatus,
      review_decision: reviewDecision,
      from: dateFrom || undefined,
      to: dateTo || undefined,
    };
    Promise.all([
      listAlerts({ ...filterParams, page, page_size: pageSize, sort: "created_at_desc" }),
      getAlertAggregate(filterParams),
    ])
      .then(([list, aggregate]) => {
        setData(list);
        setAgg(aggregate);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load alerts"))
      .finally(() => setLoading(false));
  }, [
    router.isReady,
    ruleIdFilter,
    sessionIdFilter,
    userIdFilter,
    category,
    layer,
    reviewStatus,
    reviewDecision,
    dateFrom,
    dateTo,
    page,
    pageSize,
  ]);

  // setQuery is kept for pagination-only updates.
  const setQuery = (key: string, value: string | null) => {
    const next = { ...router.query };
    if (value) next[key] = value;
    else delete next[key];
    if (key !== "page") delete next.page;
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
  };

  const handleSearch = () => {
    const next: Record<string, string> = {};
    if (draftRuleId) next.rule_id = draftRuleId;
    if (draftSessionId) next.session_id = draftSessionId;
    if (draftUserId) next.user_id = draftUserId;
    if (draftCategory) next.category = draftCategory;
    if (draftLayer) next.layer = draftLayer;
    if (draftReviewStatus) next.review_status = draftReviewStatus;
    if (draftReviewDecision) next.review_decision = draftReviewDecision;
    if (draftDateFrom) next.from = draftDateFrom;
    if (draftDateTo) next.to = draftDateTo;
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
  };

  const handleClear = () => {
    setDraftRuleId("");
    setDraftSessionId("");
    setDraftUserId("");
    setDraftCategory(null);
    setDraftLayer(null);
    setDraftReviewStatus(null);
    setDraftReviewDecision(null);
    setDraftDateFrom("");
    setDraftDateTo("");
    router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true });
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  const items = data?.items ?? [];

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 14, color: "#4e5969" }}>Guardrail Review</Text>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1d2129" }}>Alerts</Text>
      </div>

      {/* Page header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <Text style={{ fontSize: 20, fontWeight: 600, color: "#1d2129", marginBottom: 2, lineHeight: "28px" }}>
            Alerts
          </Text>
          <Text style={{ fontSize: 14, color: "#86909c" }}>
            Pick an alert to inspect the conversation and submit a review label.
          </Text>
        </div>
        {data && (
          <Text style={{ fontSize: 12, color: "#86909c" }}>
            {data.total.toLocaleString()} alert{data.total === 1 ? "" : "s"}
          </Text>
        )}
      </div>

      {/* Aggregate charts */}
      {agg && <AggregateCharts agg={agg} />}

      {/* Filter + Table card */}
      <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
        {/* Filter row */}
        <div
          style={{
            padding: "14px 20px",
            borderBottom: "1px solid #e5e6eb",
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
          }}
        >
          <TextInput
            placeholder="Rule ID (exact)"
            value={draftRuleId}
            onChange={(e) => setDraftRuleId(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            size="sm"
            style={{ width: 180 }}
          />
          <TextInput
            placeholder="Session ID"
            value={draftSessionId}
            onChange={(e) => setDraftSessionId(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            size="sm"
            style={{ width: 160 }}
          />
          <TextInput
            placeholder="User ID"
            value={draftUserId}
            onChange={(e) => setDraftUserId(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            size="sm"
            style={{ width: 160 }}
          />
          <Select
            placeholder="Category"
            data={CATEGORY_OPTIONS}
            value={draftCategory}
            onChange={(v) => setDraftCategory(v as Category | null)}
            clearable
            size="sm"
            style={{ width: 200 }}
          />
          <Select
            placeholder="Layer"
            data={LAYER_OPTIONS}
            value={draftLayer}
            onChange={(v) => setDraftLayer(v as Layer | null)}
            clearable
            size="sm"
            style={{ width: 130 }}
          />
          <Select
            placeholder="Review Status"
            data={REVIEW_STATUS_OPTIONS}
            value={draftReviewStatus}
            onChange={(v) => setDraftReviewStatus(v as ReviewStatus | null)}
            clearable
            size="sm"
            style={{ width: 170 }}
          />
          <Select
            placeholder="Review Decision"
            data={REVIEW_DECISION_OPTIONS}
            value={draftReviewDecision}
            onChange={(v) => setDraftReviewDecision(v as ReviewDecision | null)}
            clearable
            size="sm"
            style={{ width: 180 }}
          />
          <DatePickerInput
            placeholder="From"
            value={draftDateFrom ? dayjs(draftDateFrom).toDate() : null}
            onChange={(date) => setDraftDateFrom(date ? dayjs(date).format("YYYY-MM-DD") : "")}
            maxDate={draftDateTo ? dayjs(draftDateTo).toDate() : undefined}
            clearable
            valueFormat="YYYY-MM-DD"
            size="sm"
            style={{ width: 150 }}
          />
          <Text style={{ fontSize: 14, color: "#c9cdd4" }}>—</Text>
          <DatePickerInput
            placeholder="To"
            value={draftDateTo ? dayjs(draftDateTo).toDate() : null}
            onChange={(date) => setDraftDateTo(date ? dayjs(date).format("YYYY-MM-DD") : "")}
            minDate={draftDateFrom ? dayjs(draftDateFrom).toDate() : undefined}
            clearable
            valueFormat="YYYY-MM-DD"
            size="sm"
            style={{ width: 150 }}
          />
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            {loading && <Loader size="xs" />}
            <Button size="sm" style={{ background: "#1c1c1c", color: "#fff", border: "none" }} onClick={handleSearch}>
              Search
            </Button>
            <Button
              variant="outline"
              size="sm"
              style={{ borderColor: "#e5e6eb", color: "#1d2129" }}
              onClick={handleClear}
            >
              Clear filters
            </Button>
          </div>
        </div>

        {/* Table area */}
        <div>
          {error && <Text style={{ color: "#ff4245", fontSize: 14, padding: "16px 20px" }}>{error}</Text>}
          {!error && items.length === 0 && !loading && (
            <Text style={{ color: "#86909c", fontSize: 14, textAlign: "center", padding: "48px 0" }}>
              No alerts match. Try clearing filters.
            </Text>
          )}
          {items.length > 0 && (
            <ScrollArea>
              <Table highlightOnHover>
                <Table.Thead style={{ background: "#f7f8fa" }}>
                  <Table.Tr>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Timestamp</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500, minWidth: 160 }}>
                      Session
                    </Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500, minWidth: 120 }}>
                      User
                    </Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Rule</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Category</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Layer</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Runtime Action</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Decision</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Reviewed At</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {items.map((a) => (
                    <Table.Tr
                      key={a.alert_id}
                      onClick={() => router.push(`/alerts/${encodeURIComponent(a.alert_id)}`)}
                      style={{ cursor: "pointer" }}
                    >
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909c" }}>{absoluteTime(a.created_at)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={a.session_id} disabled={!a.session_id}>
                          <Text style={{ fontSize: 12, color: "#1d2129", fontFamily: "monospace" }}>
                            {truncate(a.session_id, 20)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={a.user_id} disabled={!a.user_id}>
                          <Text style={{ fontSize: 12, color: "#1d2129" }}>{truncate(a.user_id, 16)}</Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()} style={{ cursor: "default" }}>
                        <Text
                          style={{
                            fontSize: 12,
                            color: "#011ee6",
                            cursor: "pointer",
                            textDecoration: "underline",
                            fontFamily: "monospace",
                          }}
                          onClick={() => router.push(`/rules/${encodeURIComponent(a.rule_id)}`)}
                        >
                          {a.rule_name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <CategoryBadge value={a.category} />
                      </Table.Td>
                      <Table.Td>
                        <LayerBadge value={a.layer} />
                      </Table.Td>
                      <Table.Td>
                        <RuntimeActionBadge value={a.runtime_action} />
                      </Table.Td>
                      <Table.Td>
                        <ReviewDecisionBadge value={a.review_decision} />
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909c" }}>
                          {a.reviewed_at ? absoluteTime(a.reviewed_at) : "—"}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </div>

        {/* Pagination */}
        {data && (
          <Group
            justify="flex-end"
            align="center"
            gap="sm"
            style={{ padding: "12px 20px", borderTop: "1px solid #f2f3f5" }}
          >
            <Select
              data={PAGE_SIZE_OPTIONS}
              value={String(pageSize)}
              onChange={(v) => setQuery("page_size", v)}
              style={{ width: 120 }}
              size="xs"
              allowDeselect={false}
            />
            {totalPages > 1 && (
              <Pagination value={page} total={totalPages} onChange={(p) => setQuery("page", String(p))} size="sm" />
            )}
          </Group>
        )}
      </Card>
    </Stack>
  );
}
