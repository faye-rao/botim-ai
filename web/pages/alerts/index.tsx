import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import {
  Breadcrumbs,
  Button,
  Card,
  Divider,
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
import {
  CategoryBadge,
  LayerBadge,
  ReviewDecisionBadge,
  ReviewStatusBadge,
  RuntimeActionBadge,
} from "../../components/gras/Badges";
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
const REVIEW_DECISION_OPTIONS: ReviewDecision[] = ["Confirmed Risk", "False Positive"];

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
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Text fw={400} fz={14} c="#4E5969">
          Guardrail Review
        </Text>
        <Text fw={500} fz={14} c="#1D2129">
          Alerts
        </Text>
      </Breadcrumbs>
      <Divider />

      <Group justify="space-between" wrap="wrap">
        <Stack gap={0}>
          <Text fw={600} fz={24} c="#1D2129">
            Alerts
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Pick an alert to inspect the conversation and submit a review label.
          </Text>
        </Stack>
        {data && (
          <Text size="xs" c="#86909C">
            {data.total.toLocaleString()} alert{data.total === 1 ? "" : "s"}
          </Text>
        )}
      </Group>

      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Group gap={8} wrap="wrap">
            <TextInput
              placeholder="Rule ID (exact)"
              value={ruleIdFilter}
              onChange={(e) => setQuery("rule_id", e.currentTarget.value || null)}
              w={180}
            />
            <TextInput
              placeholder="Session ID"
              value={sessionIdFilter}
              onChange={(e) => setQuery("session_id", e.currentTarget.value || null)}
              w={160}
            />
            <TextInput
              placeholder="User ID"
              value={userIdFilter}
              onChange={(e) => setQuery("user_id", e.currentTarget.value || null)}
              w={160}
            />
            <Select
              placeholder="Category"
              data={CATEGORY_OPTIONS}
              value={category ?? null}
              onChange={(v) => setQuery("category", v)}
              clearable
              w={200}
            />
            <Select
              placeholder="Layer"
              data={LAYER_OPTIONS}
              value={layer ?? null}
              onChange={(v) => setQuery("layer", v)}
              clearable
              w={130}
            />
            <Select
              placeholder="Review Status"
              data={REVIEW_STATUS_OPTIONS}
              value={reviewStatus ?? null}
              onChange={(v) => setQuery("review_status", v)}
              clearable
              w={170}
            />
            <Select
              placeholder="Review Decision"
              data={REVIEW_DECISION_OPTIONS}
              value={reviewDecision ?? null}
              onChange={(v) => setQuery("review_decision", v)}
              clearable
              w={180}
            />
            <DatePickerInput
              placeholder="From"
              value={dateFrom ? dayjs(dateFrom).toDate() : null}
              onChange={(date) => setQuery("from", date ? dayjs(date).format("YYYY-MM-DD") : null)}
              maxDate={dateTo ? dayjs(dateTo).toDate() : undefined}
              clearable
              valueFormat="YYYY-MM-DD"
              w={150}
            />
            -
            <DatePickerInput
              placeholder="To"
              value={dateTo ? dayjs(dateTo).toDate() : null}
              onChange={(date) => setQuery("to", date ? dayjs(date).format("YYYY-MM-DD") : null)}
              minDate={dateFrom ? dayjs(dateFrom).toDate() : undefined}
              clearable
              valueFormat="YYYY-MM-DD"
              w={150}
            />
            <Button
              variant="subtle"
              size="xs"
              color="gray"
              onClick={() => router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true })}
            >
              Clear filters
            </Button>
            {loading && <Loader size="xs" />}
          </Group>
        </Card.Section>

        <Card.Section p={20}>
          {error && (
            <Text c="red" size="sm" mb={8}>
              {error}
            </Text>
          )}
          {!error && items.length === 0 && !loading && (
            <Text c="#86909C" size="sm" ta="center" py="xl">
              No alerts match. Try clearing filters.
            </Text>
          )}
          {items.length > 0 && (
            <ScrollArea>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Timestamp</Table.Th>
                    <Table.Th style={{ minWidth: 160 }}>Session</Table.Th>
                    <Table.Th style={{ minWidth: 120 }}>User</Table.Th>
                    <Table.Th>Rule</Table.Th>
                    <Table.Th>Category</Table.Th>
                    <Table.Th>Layer</Table.Th>
                    <Table.Th>Runtime Action</Table.Th>
                    <Table.Th>Review</Table.Th>
                    <Table.Th>Decision</Table.Th>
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
                        <Text size="xs" c="#86909C">
                          {absoluteTime(a.created_at)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={a.session_id} disabled={!a.session_id}>
                          <Text size="xs" c="#1D2129">
                            {truncate(a.session_id, 20)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={a.user_id} disabled={!a.user_id}>
                          <Text size="xs" c="#1D2129">
                            {truncate(a.user_id, 16)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()} style={{ cursor: "default" }}>
                        <Text
                          size="xs"
                          c="#011EE6"
                          style={{ cursor: "pointer", textDecoration: "underline" }}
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
                        <ReviewStatusBadge value={a.review_status} />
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
          {data && (
            <Group justify="flex-end" align="center" gap="sm" mt="md">
              <Select
                data={PAGE_SIZE_OPTIONS}
                value={String(pageSize)}
                onChange={(v) => setQuery("page_size", v)}
                w={120}
                size="xs"
                allowDeselect={false}
              />
              {totalPages > 1 && (
                <Pagination value={page} total={totalPages} onChange={(p) => setQuery("page", String(p))} />
              )}
            </Group>
          )}
        </Card.Section>
      </Card>
    </Stack>
  );
}
