import { useEffect, useState } from "react";
import { Box, Button, Card, Group, Modal, Select, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  SCENARIO_LIST,
  deleteCustomScenario,
  hideBuiltinScenario,
  loadCustomScenarios,
  loadHiddenBuiltinIds,
  saveCustomScenario,
  type Scenario,
} from "../../lib/scenarios";
import { useRouter } from "next/router";

const CHANNEL_STYLE: Record<string, { bg: string; color: string }> = {
  chat: { bg: "#E6F4FF", color: "#0091FF" },
  voice: { bg: "#EAFAEE", color: "#30D158" },
  email: { bg: "#FFF4EA", color: "#FF9230" },
  any: { bg: "#F2F3F5", color: "#86909C" },
};

const DIFFICULTY_STYLE: Record<string, { bg: string; color: string }> = {
  easy: { bg: "#EAFAEE", color: "#30D158" },
  medium: { bg: "#FFF4EA", color: "#FF9230" },
  hard: { bg: "#FFECEC", color: "#FF4245" },
};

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

function ScenarioCard({ scenario, onDelete }: { scenario: Scenario; onDelete?: (s: Scenario) => void }) {
  const router = useRouter();
  const ch = CHANNEL_STYLE[scenario.channel] ?? CHANNEL_STYLE.any;
  const diff = DIFFICULTY_STYLE[scenario.difficulty] ?? DIFFICULTY_STYLE.medium;

  return (
    <Card
      style={{
        border: "1px solid #E5E6EB",
        borderRadius: 8,
        display: "flex",
        flexDirection: "column",
        height: "100%",
      }}
      p={0}
    >
      {/* Card header */}
      <Box style={{ padding: "12px 16px", borderBottom: "1px solid #F2F3F5", flexShrink: 0 }}>
        <Group justify="space-between" gap={8} wrap="nowrap">
          <Text
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: "#1D2129",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {scenario.name}
          </Text>
          <BotimTag bg={diff.bg} color={diff.color}>
            {scenario.difficulty}
          </BotimTag>
        </Group>
      </Box>

      {/* Card body — flex: 1 pushes footer to bottom */}
      <Stack gap={10} style={{ padding: "12px 16px", flex: 1 }}>
        <Text style={{ fontSize: 13, color: "#4E5969", lineHeight: "20px" }}>{scenario.description}</Text>

        <Box style={{ background: "#F7F9FB", borderRadius: 6, padding: "8px 10px", border: "1px solid #E5E6EB" }}>
          <Text style={{ fontSize: 11, color: "#86909C", marginBottom: 4 }}>Initial message</Text>
          <Text style={{ fontSize: 12, color: "#1D2129", fontStyle: "italic", lineHeight: "18px" }}>
            "{scenario.initialInput}"
          </Text>
        </Box>

        <Group gap={6}>
          <BotimTag bg={ch.bg} color={ch.color}>
            {scenario.channel}
          </BotimTag>
          <BotimTag bg="#F0F2FF" color="#6D7CFF">
            {scenario.category}
          </BotimTag>
        </Group>
      </Stack>

      {/* Card footer — always at bottom */}
      <Box
        style={{
          padding: "10px 16px",
          borderTop: "1px solid #F2F3F5",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        }}
      >
        {onDelete && (
          <Button size="xs" variant="subtle" color="red" onClick={() => onDelete(scenario)}>
            Delete
          </Button>
        )}
        <Group gap={8}>
          <Button
            size="xs"
            variant="outline"
            style={{ borderColor: "#E5E6EB", color: "#4E5969" }}
            onClick={() => router.push(`/batches?scenario=${scenario.id}`)}
          >
            Add to Batch
          </Button>
          <Button
            size="xs"
            style={{ background: "#1C1C1C", color: "#fff" }}
            onClick={() => router.push(`/playground?scenario=${scenario.id}`)}
          >
            Run →
          </Button>
        </Group>
      </Box>
    </Card>
  );
}

// ── New Scenario Modal ──────────────────────────────────────────────────────

function NewScenarioModal({
  opened,
  onClose,
  existingCategories,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  existingCategories: string[];
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [channel, setChannel] = useState<Scenario["channel"]>("chat");
  const [category, setCategory] = useState("");
  const [difficulty, setDifficulty] = useState<Scenario["difficulty"]>("medium");
  const [userId, setUserId] = useState("");
  const [initialInput, setInitialInput] = useState("");
  const [successHint, setSuccessHint] = useState("");
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setDescription("");
    setChannel("chat");
    setCategory("");
    setDifficulty("medium");
    setUserId("");
    setInitialInput("");
    setSuccessHint("");
    setError(null);
  };

  const handleSubmit = () => {
    if (!name.trim()) return setError("Name is required");
    if (!description.trim()) return setError("Description is required");
    if (!category.trim()) return setError("Category is required");
    if (!userId.trim()) return setError("User ID is required");
    if (!initialInput.trim()) return setError("Initial message is required");

    const scenario: Scenario = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      description: description.trim(),
      channel,
      category: category.trim(),
      difficulty,
      userId: userId.trim(),
      initialInput: initialInput.trim(),
      successHint: successHint.trim() || undefined,
    };

    saveCustomScenario(scenario);
    reset();
    onCreated();
    onClose();
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={
        <Text fw={600} size="sm">
          New Scenario
        </Text>
      }
      size="md"
    >
      <Stack gap={12}>
        <TextInput
          label="Name"
          size="xs"
          placeholder="e.g. Refund Inquiry"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          required
        />
        <Textarea
          label="Description"
          size="xs"
          placeholder="Customer wants to..."
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          autosize
          minRows={2}
          maxRows={4}
          required
        />
        <Group gap={8} grow>
          <Select
            label="Channel"
            size="xs"
            data={[
              { value: "chat", label: "Chat" },
              { value: "voice", label: "Voice" },
              { value: "email", label: "Email" },
              { value: "any", label: "Any" },
            ]}
            value={channel}
            onChange={(v) => v && setChannel(v as Scenario["channel"])}
          />
          <Select
            label="Difficulty"
            size="xs"
            data={[
              { value: "easy", label: "Easy" },
              { value: "medium", label: "Medium" },
              { value: "hard", label: "Hard" },
            ]}
            value={difficulty}
            onChange={(v) => v && setDifficulty(v as Scenario["difficulty"])}
          />
        </Group>
        <Group gap={8} grow>
          <Select
            label="Category"
            size="xs"
            placeholder="Pick or type"
            data={existingCategories.map((c) => ({ value: c, label: c }))}
            value={category || null}
            onChange={(v) => setCategory(v ?? "")}
            searchable
            allowDeselect
            nothingFoundMessage="Press Enter to use custom value"
            onSearchChange={(v) => setCategory(v)}
          />
          <TextInput
            label="User ID"
            size="xs"
            placeholder="e.g. 100000079354"
            value={userId}
            onChange={(e) => setUserId(e.currentTarget.value)}
            required
          />
        </Group>
        <Textarea
          label="Initial message"
          size="xs"
          placeholder="The first thing the user says..."
          value={initialInput}
          onChange={(e) => setInitialInput(e.currentTarget.value)}
          autosize
          minRows={2}
          maxRows={4}
          required
        />
        <TextInput
          label="Success hint (optional)"
          size="xs"
          placeholder="A keyword that should appear in a successful response"
          value={successHint}
          onChange={(e) => setSuccessHint(e.currentTarget.value)}
        />

        {error && (
          <Text size="xs" c="red">
            {error}
          </Text>
        )}

        <Group justify="flex-end" gap={8} mt={4}>
          <Button
            size="sm"
            variant="default"
            style={{ background: "#F2F3F5", border: "none", color: "#1D2129" }}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button size="sm" style={{ background: "#1C1C1C", color: "#fff" }} onClick={handleSubmit}>
            Save
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function ScenariosPage() {
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [customScenarios, setCustomScenarios] = useState<Scenario[]>([]);
  const [hiddenBuiltinIds, setHiddenBuiltinIds] = useState<string[]>([]);
  const [modalOpen, { close: closeModal }] = useDisclosure(false);
  const [pendingDelete, setPendingDelete] = useState<Scenario | null>(null);

  useEffect(() => {
    setCustomScenarios(loadCustomScenarios());
    setHiddenBuiltinIds(loadHiddenBuiltinIds());
  }, []);

  const refreshLists = () => {
    setCustomScenarios(loadCustomScenarios());
    setHiddenBuiltinIds(loadHiddenBuiltinIds());
  };

  const customIds = new Set(customScenarios.map((s) => s.id));
  const hiddenSet = new Set(hiddenBuiltinIds);

  const confirmDelete = () => {
    if (!pendingDelete) return;
    if (customIds.has(pendingDelete.id)) {
      deleteCustomScenario(pendingDelete.id);
    } else {
      hideBuiltinScenario(pendingDelete.id);
    }
    setPendingDelete(null);
    refreshLists();
  };

  const allScenarios = [...customScenarios, ...SCENARIO_LIST.filter((s) => !hiddenSet.has(s.id))];
  const categories = Array.from(new Set(allScenarios.map((s) => s.category)));

  const filtered = allScenarios.filter((s) => {
    if (
      search &&
      !s.name.toLowerCase().includes(search.toLowerCase()) &&
      !s.description.toLowerCase().includes(search.toLowerCase())
    )
      return false;
    if (channelFilter && s.channel !== channelFilter) return false;
    if (categoryFilter && s.category !== categoryFilter) return false;
    return true;
  });

  return (
    <Stack gap={20}>
      <NewScenarioModal
        opened={modalOpen}
        onClose={closeModal}
        existingCategories={categories}
        onCreated={refreshLists}
      />

      {/* Delete confirmation */}
      <Modal
        opened={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        title={
          <Text fw={600} size="sm">
            Confirm Deletion
          </Text>
        }
        size="sm"
        centered
      >
        <Stack gap={14}>
          <Text size="sm" c="#4E5969">
            Delete scenario "<strong style={{ color: "#1D2129" }}>{pendingDelete?.name}</strong>"? This cannot be
            undone.
          </Text>
          <Group justify="flex-end" gap={8}>
            <Button
              size="sm"
              variant="default"
              style={{ background: "#F2F3F5", border: "none", color: "#1D2129" }}
              onClick={() => setPendingDelete(null)}
            >
              Cancel
            </Button>
            <Button size="sm" color="red" onClick={confirmDelete}>
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Breadcrumb */}
      <Group gap={6}>
        <Text style={{ fontSize: 14, color: "#4E5969" }}>Playground</Text>
        <Text style={{ fontSize: 14, color: "#C9CDD4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1D2129" }}>Scenarios</Text>
      </Group>

      {/* Title */}
      <Group justify="space-between" align="flex-start">
        <div>
          <Text style={{ fontSize: 20, fontWeight: 600, color: "#1D2129", marginBottom: 2, lineHeight: "28px" }}>
            Scenario Catalog
          </Text>
          <Text style={{ fontSize: 14, color: "#86909C" }}>
            {filtered.length} scenario{filtered.length !== 1 ? "s" : ""}
          </Text>
        </div>
      </Group>

      {/* Filter bar */}
      <Group gap={8} wrap="wrap">
        <TextInput
          placeholder="Search scenarios…"
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          size="sm"
          style={{ width: 240 }}
        />
        <Select
          size="sm"
          placeholder="Channel"
          clearable
          data={[
            { value: "chat", label: "Chat" },
            { value: "voice", label: "Voice" },
            { value: "email", label: "Email" },
          ]}
          value={channelFilter}
          onChange={setChannelFilter}
          style={{ width: 130 }}
        />
        <Select
          size="sm"
          placeholder="Category"
          clearable
          data={categories.map((c) => ({ value: c, label: c }))}
          value={categoryFilter}
          onChange={setCategoryFilter}
          style={{ width: 160 }}
        />
        {(search || channelFilter || categoryFilter) && (
          <Button
            variant="transparent"
            size="sm"
            c="#86909C"
            onClick={() => {
              setSearch("");
              setChannelFilter(null);
              setCategoryFilter(null);
            }}
          >
            Clear
          </Button>
        )}
      </Group>

      {/* Card grid */}
      {filtered.length === 0 ? (
        <Text size="sm" c="#86909C" ta="center" py="xl">
          No scenarios match the current filters.
        </Text>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 16 }}>
          {filtered.map((s) => (
            <ScenarioCard key={s.id} scenario={s} onDelete={setPendingDelete} />
          ))}
        </div>
      )}
    </Stack>
  );
}
