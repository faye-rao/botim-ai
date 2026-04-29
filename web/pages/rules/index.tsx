import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import {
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
import {
  CategoryBadge,
  LayerBadge,
  RuleStatusBadge,
} from "../../components/gras/Badges";
import { absoluteTime, pct, relativeTime } from "../../components/gras/utils";
import {
  type Category,
  type Layer,
  type RuleListItem,
  type RuleStatus,
  listRules,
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
const STATUS_OPTIONS: RuleStatus[] = ["Active", "Disabled", "Shadow"];

const PAGE_SIZE_OPTIONS = [
  { value: "10", label: "10 / page" },
  { value: "20", label: "20 / page" },
  { value: "50", label: "50 / page" },
];

export default function RulesPage() {
  const router = useRouter();
  const [rules, setRules] = useState<RuleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Filters live in the URL query string so back/forward + reload stays put.
  const search = (router.query.search as string | undefined) ?? "";
  const category = (router.query.category as Category | undefined) ?? undefined;
  const layer = (router.query.layer as Layer | undefined) ?? undefined;
  const status = (router.query.status as RuleStatus | undefined) ?? undefined;

  const [searchInput, setSearchInput] = useState(search);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  // Debounced URL sync from the search input.
  useEffect(() => {
    const handle = setTimeout(() => {
      if (searchInput === search) return;
      const next = { ...router.query };
      if (searchInput) next.search = searchInput;
      else delete next.search;
      router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
    }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!router.isReady) return;
    setLoading(true);
    setError(null);
    setPage(1);
    listRules({ search: search || undefined, category, layer, status })
      .then((items) => setRules(items))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load rules"))
      .finally(() => setLoading(false));
  }, [router.isReady, search, category, layer, status]);

  const setQuery = (key: string, value: string | null) => {
    const next = { ...router.query };
    if (value) next[key] = value;
    else delete next[key];
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
  };

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 14, color: "#4e5969" }}>Guardrail Review</Text>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1d2129" }}>Rules</Text>
      </div>

      {/* Page header */}
      <div>
        <Text style={{ fontSize: 20, fontWeight: 600, color: "#1d2129", marginBottom: 2, lineHeight: "28px" }}>
          Guardrail Rules
        </Text>
        <Text style={{ fontSize: 14, color: "#86909c" }}>
          Review which rules are firing, how often, and at what false-positive rate.
        </Text>
      </div>

      {/* Filter + Table card */}
      <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
        {/* Filter row */}
        <div
          style={{
            padding: "14px 20px",
            borderBottom: "1px solid #f2f3f5",
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
          }}
        >
          <TextInput
            placeholder="Search by rule_id or name"
            value={searchInput}
            onChange={(e) => setSearchInput(e.currentTarget.value)}
            size="sm"
            style={{ width: 260 }}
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
            style={{ width: 140 }}
          />
          <Select
            placeholder="Status"
            data={STATUS_OPTIONS}
            value={status ?? null}
            onChange={(v) => setQuery("status", v)}
            clearable
            size="sm"
            style={{ width: 140 }}
          />
          {loading && <Loader size="xs" />}
          <Text style={{ fontSize: 12, color: "#86909c", marginLeft: "auto" }}>
            {rules.length} rule{rules.length === 1 ? "" : "s"}
          </Text>
        </div>

        {/* Table area */}
        <div>
          {error && (
            <Text style={{ color: "#ff4245", fontSize: 14, padding: "16px 20px" }}>{error}</Text>
          )}
          {!error && rules.length === 0 && !loading && (
            <Text style={{ color: "#86909c", fontSize: 14, textAlign: "center", padding: "48px 0" }}>
              No rules match. Try clearing filters, or run <code>python -m api.gras.seed</code>.
            </Text>
          )}
          {rules.length > 0 && (
            <ScrollArea>
              <Table highlightOnHover>
                <Table.Thead style={{ background: "#f7f8fa" }}>
                  <Table.Tr>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Rule ID</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Name</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Category</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Layer</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Trigger Count</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Last Trigger</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Pending</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>FP Rate (30d)</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Status</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rules.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                    <Table.Tr
                      key={r.rule_id}
                      onClick={() => router.push(`/rules/${encodeURIComponent(r.rule_id)}`)}
                      style={{ cursor: "pointer" }}
                    >
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1d2129", fontFamily: "monospace" }}>
                          {r.rule_id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 14, color: "#1d2129", fontWeight: 500 }}>{r.name}</Text>
                      </Table.Td>
                      <Table.Td><CategoryBadge value={r.category} /></Table.Td>
                      <Table.Td><LayerBadge value={r.layer} /></Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 14, color: "#1d2129", fontWeight: 500 }}>
                          {r.trigger_count}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={relativeTime(r.last_trigger_at)} disabled={!r.last_trigger_at}>
                          <Text style={{ fontSize: 12, color: "#86909c" }}>
                            {absoluteTime(r.last_trigger_at)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        {r.pending_count > 0 ? (
                          <span
                            style={{
                              background: "#fff4ea",
                              color: "#ff9230",
                              borderRadius: 4,
                              padding: "2px 8px",
                              fontSize: 12,
                              fontWeight: 500,
                            }}
                          >
                            {r.pending_count}
                          </span>
                        ) : (
                          <Text style={{ fontSize: 12, color: "#86909c" }}>—</Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 14, color: "#1d2129" }}>{pct(r.fp_rate_30d)}</Text>
                      </Table.Td>
                      <Table.Td><RuleStatusBadge value={r.status} /></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </div>

        {/* Pagination */}
        {rules.length > 0 && (
          <Group
            justify="flex-end"
            align="center"
            gap="sm"
            style={{ padding: "12px 20px", borderTop: "1px solid #f2f3f5" }}
          >
            <Select
              data={PAGE_SIZE_OPTIONS}
              value={String(pageSize)}
              onChange={(v) => { setPageSize(parseInt(v ?? "20", 10) || 20); setPage(1); }}
              style={{ width: 120 }}
              size="xs"
              allowDeselect={false}
            />
            {Math.ceil(rules.length / pageSize) > 1 && (
              <Pagination
                value={page}
                total={Math.ceil(rules.length / pageSize)}
                onChange={setPage}
                size="sm"
              />
            )}
          </Group>
        )}
      </Card>
    </Stack>
  );
}
