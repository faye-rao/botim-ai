import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import {
  Badge,
  Breadcrumbs,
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
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Text fw={400} fz={14} c="#4E5969">
          Guardrail Review
        </Text>
        <Text fw={500} fz={14} c="#1D2129">
          Rules
        </Text>
      </Breadcrumbs>
      <Divider />

      <Group justify="space-between" wrap="wrap">
        <Stack gap={0}>
          <Text fw={600} fz={24} c="#1D2129">
            Guardrail Rules
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Review which rules are firing, how often, and at what false-positive rate.
          </Text>
        </Stack>
      </Group>

      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Group gap={8} wrap="wrap">
            <TextInput
              placeholder="Search by rule_id or name"
              value={searchInput}
              onChange={(e) => setSearchInput(e.currentTarget.value)}
              w={260}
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
              w={140}
            />
            <Select
              placeholder="Status"
              data={STATUS_OPTIONS}
              value={status ?? null}
              onChange={(v) => setQuery("status", v)}
              clearable
              w={140}
            />
            {loading && <Loader size="xs" />}
            <Text size="xs" c="#86909C" ml="auto">
              {rules.length} rule{rules.length === 1 ? "" : "s"}
            </Text>
          </Group>
        </Card.Section>

        <Card.Section p="16px 20px">
          {error && (
            <Text c="red" size="sm" mb={8}>
              {error}
            </Text>
          )}
          {!error && rules.length === 0 && !loading && (
            <Text c="#86909C" size="sm" ta="center" py="xl">
              No rules match. Try clearing filters, or run <code>python -m api.gras.seed</code>.
            </Text>
          )}
          {rules.length > 0 && (
            <ScrollArea>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Rule ID</Table.Th>
                    <Table.Th>Name</Table.Th>
                    <Table.Th>Category</Table.Th>
                    <Table.Th>Layer</Table.Th>
                    <Table.Th>Trigger Count</Table.Th>
                    <Table.Th>Last Trigger</Table.Th>
                    <Table.Th>Pending</Table.Th>
                    <Table.Th>FP Rate (30d)</Table.Th>
                    <Table.Th>Status</Table.Th>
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
                        <Text size="xs" c="#1D2129">
                          {r.rule_id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="#1D2129" fw={500}>
                          {r.name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <CategoryBadge value={r.category} />
                      </Table.Td>
                      <Table.Td>
                        <LayerBadge value={r.layer} />
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="#1D2129" fw={500}>
                          {r.trigger_count}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={relativeTime(r.last_trigger_at)} disabled={!r.last_trigger_at}>
                          <Text size="xs" c="#86909C">
                            {absoluteTime(r.last_trigger_at)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        {r.pending_count > 0 ? (
                          <Badge size="sm" color="orange" variant="light">
                            {r.pending_count}
                          </Badge>
                        ) : (
                          <Text size="xs" c="#86909C">
                            —
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="#1D2129">
                          {pct(r.fp_rate_30d)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <RuleStatusBadge value={r.status} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
          {rules.length > 0 && (
            <Group justify="flex-end" align="center" gap="sm" mt="md">
              <Select
                data={PAGE_SIZE_OPTIONS}
                value={String(pageSize)}
                onChange={(v) => { setPageSize(parseInt(v ?? "20", 10) || 20); setPage(1); }}
                w={120}
                size="xs"
                allowDeselect={false}
              />
              {Math.ceil(rules.length / pageSize) > 1 && (
                <Pagination
                  value={page}
                  total={Math.ceil(rules.length / pageSize)}
                  onChange={setPage}
                />
              )}
            </Group>
          )}
        </Card.Section>
      </Card>
    </Stack>
  );
}
