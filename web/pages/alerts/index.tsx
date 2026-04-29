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
import { DatePickerInput } from "@mantine/dates";
import dayjs from "dayjs";
import { CategoryBadge, LayerBadge, ReviewDecisionBadge, RuntimeActionBadge } from "../../components/gras/Badges";
import { absoluteTime, truncate } from "../../components/gras/utils";
import {
  type AlertListResponse,
  type Category,
  type Layer,
  type ReviewDecision,
  type ReviewStatus,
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
const LAYER_OPTIONS: Layer[] = ["L1", "L2", "L1+L2"];
const REVIEW_STATUS_OPTIONS: ReviewStatus[] = ["Pending", "Reviewed"];
const REVIEW_DECISION_OPTIONS: ReviewDecision[] = ["Confirmed Risk", "False Positive", "Awaiting Review"];

const PAGE_SIZE_OPTIONS = [
  { value: "10", label: "10 / page" },
  { value: "20", label: "20 / page" },
  { value: "50", label: "50 / page" },
];

export default function AlertsPage() {
  const router = useRouter();
  const [data, setData] = useState<AlertListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  const pageSize = parseInt((router.query.page_size as string | undefined) ?? "20", 10) || 20;

  useEffect(() => {
    if (!router.isReady) return;
    setLoading(true);
    setError(null);
    listAlerts({
      rule_id: ruleIdFilter || undefined,
      session_id: sessionIdFilter || undefined,
      user_id: userIdFilter || undefined,
      category,
      layer,
      review_status: reviewStatus,
      review_decision: reviewDecision,
      from: dateFrom || undefined,
      to: dateTo || undefined,
      page,
      page_size: pageSize,
      sort: "created_at_desc",
    })
      .then(setData)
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

  const setQuery = (key: string, value: string | null) => {
    const next = { ...router.query };
    if (value) next[key] = value;
    else delete next[key];
    // Always reset to page 1 when a filter changes.
    if (key !== "page") delete next.page;
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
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
            value={ruleIdFilter}
            onChange={(e) => setQuery("rule_id", e.currentTarget.value || null)}
            size="sm"
            style={{ width: 180 }}
          />
          <TextInput
            placeholder="Session ID"
            value={sessionIdFilter}
            onChange={(e) => setQuery("session_id", e.currentTarget.value || null)}
            size="sm"
            style={{ width: 160 }}
          />
          <TextInput
            placeholder="User ID"
            value={userIdFilter}
            onChange={(e) => setQuery("user_id", e.currentTarget.value || null)}
            size="sm"
            style={{ width: 160 }}
          />
          <Select
            placeholder="Category"
            data={CATEGORY_OPTIONS}
            value={category ?? null}
            onChange={(v) => setQuery("category", v)}
            clearable
            size="sm"
            style={{ width: 200 }}
          />
          <Select
            placeholder="Layer"
            data={LAYER_OPTIONS}
            value={layer ?? null}
            onChange={(v) => setQuery("layer", v)}
            clearable
            size="sm"
            style={{ width: 130 }}
          />
          <Select
            placeholder="Review Status"
            data={REVIEW_STATUS_OPTIONS}
            value={reviewStatus ?? null}
            onChange={(v) => setQuery("review_status", v)}
            clearable
            size="sm"
            style={{ width: 170 }}
          />
          <Select
            placeholder="Review Decision"
            data={REVIEW_DECISION_OPTIONS}
            value={reviewDecision ?? null}
            onChange={(v) => setQuery("review_decision", v)}
            clearable
            size="sm"
            style={{ width: 180 }}
          />
          <DatePickerInput
            placeholder="From"
            value={dateFrom ? dayjs(dateFrom).toDate() : null}
            onChange={(date) => setQuery("from", date ? dayjs(date).format("YYYY-MM-DD") : null)}
            maxDate={dateTo ? dayjs(dateTo).toDate() : undefined}
            clearable
            valueFormat="YYYY-MM-DD"
            size="sm"
            style={{ width: 150 }}
          />
          <Text style={{ fontSize: 14, color: "#c9cdd4" }}>—</Text>
          <DatePickerInput
            placeholder="To"
            value={dateTo ? dayjs(dateTo).toDate() : null}
            onChange={(date) => setQuery("to", date ? dayjs(date).format("YYYY-MM-DD") : null)}
            minDate={dateFrom ? dayjs(dateFrom).toDate() : undefined}
            clearable
            valueFormat="YYYY-MM-DD"
            size="sm"
            style={{ width: 150 }}
          />
          <Button
            variant="transparent"
            size="xs"
            c="#86909c"
            onClick={() => router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true })}
          >
            Clear filters
          </Button>
          {loading && <Loader size="xs" />}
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
