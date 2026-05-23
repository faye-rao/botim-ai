import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import {
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  ScrollArea,
  Select,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { CategoryBadge, LayerBadge, RuleStatusBadge } from "../../components/gras/Badges";
import { absoluteTime, pct, relativeTime } from "../../components/gras/utils";
import {
  type Category,
  type Layer,
  type Rule,
  type RuleCreateRequest,
  type RuleListItem,
  type RuleStatus,
  type RuntimeAction,
  type Severity,
  createRule,
  listRules,
  updateRule,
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
const STATUS_OPTIONS: RuleStatus[] = ["Active", "Disabled", "Shadow"];
const SEVERITY_OPTIONS: Severity[] = ["Critical", "High", "Medium", "Low"];
const ACTION_OPTIONS: RuntimeAction[] = ["Allow", "Block", "Route", "Fallback"];

const PAGE_SIZE_OPTIONS = [
  { value: "10", label: "10 / page" },
  { value: "20", label: "20 / page" },
  { value: "50", label: "50 / page" },
];

// ── Rule create / edit modal ─────────────────────────────────────────────────

interface RuleFormState {
  name: string;
  description: string;
  category: Category | "";
  layer: Layer;
  severity: Severity | "";
  default_action: RuntimeAction | "";
  status: RuleStatus;
  l1_patterns: string[];
  l1_threat_type: string;
  l1_case_sensitive: boolean;
  l2_confidence_threshold: number | "";
  l2_model: string;
}

const EMPTY_FORM: RuleFormState = {
  name: "",
  description: "",
  category: "",
  layer: "L1",
  severity: "",
  default_action: "",
  status: "Active",
  l1_patterns: [],
  l1_threat_type: "",
  l1_case_sensitive: false,
  l2_confidence_threshold: "",
  l2_model: "",
};

function ruleToForm(r: Rule): RuleFormState {
  return {
    name: r.name,
    description: r.description,
    category: r.category,
    layer: r.layer,
    severity: r.severity,
    default_action: r.default_action,
    status: r.status,
    l1_patterns: [],
    l1_threat_type: "",
    l1_case_sensitive: false,
    l2_confidence_threshold: "",
    l2_model: "",
  };
}

interface RuleModalProps {
  opened: boolean;
  editRule: Rule | null;
  onClose: () => void;
  onSaved: () => void;
}

function RuleModal({ opened, editRule, onClose, onSaved }: RuleModalProps) {
  const [form, setForm] = useState<RuleFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setForm(editRule ? ruleToForm(editRule) : EMPTY_FORM);
      setFormError(null);
    }
  }, [opened, editRule]);

  const set = <K extends keyof RuleFormState>(key: K, val: RuleFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: val }));

  const showL1 = form.layer === "L1";
  const showL2 = form.layer === "L2";

  const handleSave = async () => {
    if (!form.name.trim()) {
      setFormError("Name is required");
      return;
    }
    if (!form.description.trim()) {
      setFormError("Description is required");
      return;
    }
    if (!form.category) {
      setFormError("Category is required");
      return;
    }
    if (!form.severity) {
      setFormError("Severity is required");
      return;
    }
    if (!form.default_action) {
      setFormError("Default Action is required");
      return;
    }

    const body: RuleCreateRequest = {
      name: form.name.trim(),
      description: form.description.trim(),
      category: form.category as Category,
      layer: form.layer,
      severity: form.severity as Severity,
      default_action: form.default_action as RuntimeAction,
      status: form.status,
      l1_patterns: showL1 && form.l1_patterns.length ? form.l1_patterns : null,
      l1_threat_type: showL1 && form.l1_threat_type.trim() ? form.l1_threat_type.trim() : null,
      l1_case_sensitive: showL1 ? form.l1_case_sensitive : false,
      l2_confidence_threshold:
        showL2 && form.l2_confidence_threshold !== "" ? Number(form.l2_confidence_threshold) : null,
      l2_model: showL2 && form.l2_model.trim() ? form.l2_model.trim() : null,
    };

    setSaving(true);
    setFormError(null);
    try {
      if (editRule) {
        await updateRule(editRule.rule_id, body);
      } else {
        await createRule(body);
      }
      onSaved();
      onClose();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Failed to save rule");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text fw={600} c="#1d2129">
          {editRule ? "Edit Rule" : "Add Rule"}
        </Text>
      }
      size="lg"
      centered
    >
      <Stack gap={12}>
        <TextInput
          label="Name"
          placeholder="Rule name"
          required
          value={form.name}
          onChange={(e) => set("name", e.currentTarget.value)}
        />
        <Textarea
          label="Description"
          placeholder="What this rule detects and why"
          required
          value={form.description}
          onChange={(e) => set("description", e.currentTarget.value)}
          autosize
          minRows={2}
          maxRows={4}
        />
        <Select
          label="Category"
          placeholder="Select category"
          required
          data={CATEGORY_OPTIONS}
          value={form.category || null}
          onChange={(v) => set("category", (v as Category) ?? "")}
        />
        <Box>
          <Text size="sm" fw={500} mb={4}>
            Layer
          </Text>
          <SegmentedControl
            data={LAYER_OPTIONS}
            value={form.layer}
            onChange={(v) => set("layer", v as Layer)}
            fullWidth
          />
        </Box>
        <Group grow>
          <Select
            label="Severity"
            placeholder="Select severity"
            required
            data={SEVERITY_OPTIONS}
            value={form.severity || null}
            onChange={(v) => set("severity", (v as Severity) ?? "")}
          />
          <Select
            label="Default Action"
            placeholder="Select action"
            required
            data={ACTION_OPTIONS}
            value={form.default_action || null}
            onChange={(v) => set("default_action", (v as RuntimeAction) ?? "")}
          />
          <Select
            label="Status"
            data={STATUS_OPTIONS}
            value={form.status}
            onChange={(v) => set("status", (v as RuleStatus) ?? "Active")}
            allowDeselect={false}
          />
        </Group>

        {showL1 && (
          <>
            <Divider label="Layer 1 Config" labelPosition="left" />
            <TagsInput
              label="Patterns"
              placeholder="Enter pattern and press Enter"
              value={form.l1_patterns}
              onChange={(v) => set("l1_patterns", v)}
              splitChars={[","]}
            />
            <TextInput
              label="Threat Type"
              placeholder="e.g. SecurityThreat"
              value={form.l1_threat_type}
              onChange={(e) => set("l1_threat_type", e.currentTarget.value)}
            />
            <Switch
              label="Case Sensitive"
              checked={form.l1_case_sensitive}
              onChange={(e) => set("l1_case_sensitive", e.currentTarget.checked)}
            />
          </>
        )}

        {showL2 && (
          <>
            <Divider label="Layer 2 Config" labelPosition="left" />
            <NumberInput
              label="Confidence Threshold"
              placeholder="0.0 – 1.0"
              value={form.l2_confidence_threshold}
              onChange={(v) => set("l2_confidence_threshold", v === "" ? "" : Number(v))}
              min={0}
              max={1}
              step={0.05}
              decimalScale={2}
            />
            <TextInput
              label="Model"
              placeholder="e.g. gpt-4o-mini"
              value={form.l2_model}
              onChange={(e) => set("l2_model", e.currentTarget.value)}
            />
          </>
        )}

        {formError && (
          <Text c="red" size="sm">
            {formError}
          </Text>
        )}

        <Group justify="flex-end" mt={4}>
          <Button variant="outline" style={{ borderColor: "#e5e6eb", color: "#1d2129" }} onClick={onClose}>
            Cancel
          </Button>
          <Button
            style={{ background: "#1c1c1c", color: "#fff", border: "none" }}
            onClick={handleSave}
            loading={saving}
          >
            {editRule ? "Save changes" : "Create rule"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function RulesPage() {
  const router = useRouter();
  const [rules, setRules] = useState<RuleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [modalOpened, { open: openModal, close: closeModal }] = useDisclosure(false);
  const [editTarget, setEditTarget] = useState<Rule | null>(null);

  // Committed filters live in the URL; draft state is local until Search is clicked.
  const search = (router.query.search as string | undefined) ?? "";
  const category = (router.query.category as Category | undefined) ?? undefined;
  const layer = (router.query.layer as Layer | undefined) ?? undefined;
  const status = (router.query.status as RuleStatus | undefined) ?? undefined;

  const [draftSearch, setDraftSearch] = useState(search);
  const [draftCategory, setDraftCategory] = useState<Category | null>(category ?? null);
  const [draftLayer, setDraftLayer] = useState<Layer | null>(layer ?? null);
  const [draftStatus, setDraftStatus] = useState<RuleStatus | null>(status ?? null);

  useEffect(() => {
    if (!router.isReady) return;
    setDraftSearch(search);
    setDraftCategory(category ?? null);
    setDraftLayer(layer ?? null);
    setDraftStatus(status ?? null);
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadRules = () => {
    setLoading(true);
    setError(null);
    setPage(1);
    listRules({ search: search || undefined, category, layer, status })
      .then((items) => setRules(items))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load rules"))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!router.isReady) return;
    loadRules();
  }, [router.isReady, search, category, layer, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSearch = () => {
    const next: Record<string, string> = {};
    if (draftSearch) next.search = draftSearch;
    if (draftCategory) next.category = draftCategory;
    if (draftLayer) next.layer = draftLayer;
    if (draftStatus) next.status = draftStatus;
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true });
  };

  const handleClear = () => {
    setDraftSearch("");
    setDraftCategory(null);
    setDraftLayer(null);
    setDraftStatus(null);
    router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true });
  };

  const handleAddRule = () => {
    setEditTarget(null);
    openModal();
  };

  const handleEditRule = (e: React.MouseEvent, r: RuleListItem) => {
    e.stopPropagation();
    // Build a minimal Rule shape from the list item for pre-filling the form.
    const stub: Rule = {
      rule_id: r.rule_id,
      name: r.name,
      category: r.category,
      layer: r.layer,
      status: r.status,
      description: "",
      rule_logic: "",
      severity: "Medium",
      default_action: "Block",
      created_at: "",
    };
    setEditTarget(stub);
    openModal();
  };

  return (
    <>
      <RuleModal opened={modalOpened} editRule={editTarget} onClose={closeModal} onSaved={loadRules} />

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
          <Button style={{ background: "#1c1c1c", color: "#fff", border: "none" }} onClick={handleAddRule}>
            Add Rule
          </Button>
        </Group>

        <Card withBorder>
          <Card.Section p="16px 20px 0">
            <Group gap={8} wrap="wrap">
              <TextInput
                placeholder="Search by rule_id or name"
                value={draftSearch}
                onChange={(e) => setDraftSearch(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                w={260}
              />
              <Select
                placeholder="Category"
                data={CATEGORY_OPTIONS}
                value={draftCategory}
                onChange={(v) => setDraftCategory(v as Category | null)}
                clearable
                w={200}
              />
              <Select
                placeholder="Layer"
                data={LAYER_OPTIONS}
                value={draftLayer}
                onChange={(v) => setDraftLayer(v as Layer | null)}
                clearable
                w={140}
              />
              <Select
                placeholder="Status"
                data={STATUS_OPTIONS}
                value={draftStatus}
                onChange={(v) => setDraftStatus(v as RuleStatus | null)}
                clearable
                w={140}
              />
              {loading && <Loader size="xs" />}
              <Text size="xs" c="#86909C">
                {rules.length} rule{rules.length === 1 ? "" : "s"}
              </Text>
              <Group gap={8} ml="auto">
                <Button
                  size="sm"
                  style={{ background: "#1c1c1c", color: "#fff", border: "none" }}
                  onClick={handleSearch}
                >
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
              </Group>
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
                      <Table.Th>Awaiting Review</Table.Th>
                      <Table.Th>FP Rate (30d)</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th></Table.Th>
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
                        <Table.Td onClick={(e) => e.stopPropagation()} style={{ cursor: "default" }}>
                          <Button
                            size="xs"
                            variant="outline"
                            style={{ borderColor: "#e5e6eb", color: "#1d2129" }}
                            onClick={(e) => handleEditRule(e, r)}
                          >
                            Edit
                          </Button>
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
                  onChange={(v) => {
                    setPageSize(parseInt(v ?? "20", 10) || 20);
                    setPage(1);
                  }}
                  w={120}
                  size="xs"
                  allowDeselect={false}
                />
                {Math.ceil(rules.length / pageSize) > 1 && (
                  <Pagination value={page} total={Math.ceil(rules.length / pageSize)} onChange={setPage} />
                )}
              </Group>
            )}
          </Card.Section>
        </Card>
      </Stack>
    </>
  );
}
