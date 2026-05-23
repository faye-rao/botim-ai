import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useRouter } from "next/router";
import type { BatchRun } from "../../lib/batchStore";
import { SCENARIO_LIST } from "../../lib/scenarios";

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
  queued: { bg: "#F2F3F5", color: "#86909C" },
  running: { bg: "#E6F4FF", color: "#0091FF" },
  completed: { bg: "#EAFAEE", color: "#30D158" },
  errored: { bg: "#FFECEC", color: "#FF4245" },
  cancelled: { bg: "#FFF4EA", color: "#FF9230" },
};

function NewBatchModal({
  opened,
  onClose,
  onCreated,
  presetScenario,
}: {
  opened: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
  presetScenario?: string;
}) {
  const [scenarioIds, setScenarioIds] = useState<string[]>(presetScenario ? [presetScenario] : []);
  const [agentVersion, setAgentVersion] = useState("v1.0");
  const [persona, setPersona] = useState("neutral");
  const [concurrency, setConcurrency] = useState<number>(1);
  const [tag, setTag] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (presetScenario && !scenarioIds.includes(presetScenario)) {
      setScenarioIds([presetScenario]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetScenario]);

  const handleSubmit = async () => {
    if (scenarioIds.length === 0) {
      setError("Select at least one scenario");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/playground/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarioIds, agentVersion, persona, concurrency, tag: tag || undefined }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      const { id } = await res.json();
      onCreated(id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setLoading(false);
    }
  };

  const toggleScenario = (id: string) =>
    setScenarioIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text fw={600} size="sm">
          New Batch Run
        </Text>
      }
      size="md"
    >
      <Stack gap={14}>
        {/* Scenario multi-select */}
        <Box>
          <Text size="xs" c="#86909C" mb={8}>
            Scenarios (select one or more)
          </Text>
          <Stack gap={6}>
            {SCENARIO_LIST.map((s) => (
              <Group key={s.id} gap={8} style={{ cursor: "pointer" }} onClick={() => toggleScenario(s.id)}>
                <Checkbox checked={scenarioIds.includes(s.id)} readOnly size="sm" />
                <Box style={{ flex: 1 }}>
                  <Text size="sm" c="#1D2129">
                    {s.name}
                  </Text>
                  <Text size="xs" c="#86909C">
                    {s.description}
                  </Text>
                </Box>
              </Group>
            ))}
          </Stack>
        </Box>

        <Group gap={8} grow>
          <Select
            label="Agent Version"
            size="xs"
            data={[
              { value: "v1.0", label: "v1.0 (current)" },
              { value: "v0.9", label: "v0.9 (staging)" },
            ]}
            value={agentVersion}
            onChange={(v) => v && setAgentVersion(v)}
          />
          <Select
            label="Persona"
            size="xs"
            data={[
              { value: "neutral", label: "Neutral" },
              { value: "angry", label: "Angry" },
              { value: "confused", label: "Confused" },
              { value: "happy", label: "Happy" },
            ]}
            value={persona}
            onChange={(v) => v && setPersona(v)}
          />
        </Group>

        <Group gap={8} grow>
          <NumberInput
            label="Concurrency"
            size="xs"
            min={1}
            max={10}
            value={concurrency}
            onChange={(v) => setConcurrency(Number(v) || 1)}
          />
          <TextInput
            label="Tag (optional)"
            size="xs"
            placeholder="e.g. sprint-12"
            value={tag}
            onChange={(e) => setTag(e.currentTarget.value)}
          />
        </Group>

        {error && (
          <Text size="xs" c="red">
            {error}
          </Text>
        )}

        <Group justify="flex-end" gap={8}>
          <Button
            size="sm"
            variant="default"
            style={{ background: "#F2F3F5", border: "none", color: "#1D2129" }}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button size="sm" style={{ background: "#1C1C1C", color: "#fff" }} loading={loading} onClick={handleSubmit}>
            Start Batch ({scenarioIds.length})
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function BatchesPage() {
  const router = useRouter();
  const [batches, setBatches] = useState<BatchRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [modalOpen, { open: openModal, close: closeModal }] = useDisclosure(false);
  const presetScenario = typeof router.query.scenario === "string" ? router.query.scenario : undefined;

  const load = async () => {
    try {
      const res = await fetch("/api/v1/playground/batches");
      setBatches(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = batches.filter((b) => !statusFilter || b.status === statusFilter);

  const handleCreated = (id: string) => {
    router.push(`/batches/${id}`);
  };

  return (
    <>
      <NewBatchModal
        opened={modalOpen || (!!presetScenario && batches.length === 0 && !loading)}
        onClose={closeModal}
        onCreated={handleCreated}
        presetScenario={presetScenario}
      />

      <Stack gap={20}>
        {/* Breadcrumb */}
        <Group gap={6}>
          <Text style={{ fontSize: 14, color: "#4E5969" }}>Playground</Text>
          <Text style={{ fontSize: 14, color: "#C9CDD4" }}>/</Text>
          <Text style={{ fontSize: 14, fontWeight: 500, color: "#1D2129" }}>Batch Runs</Text>
        </Group>

        {/* Title row */}
        <Group justify="space-between" align="flex-start">
          <div>
            <Text style={{ fontSize: 20, fontWeight: 600, color: "#1D2129", marginBottom: 2, lineHeight: "28px" }}>
              Batch Runs
            </Text>
            <Text style={{ fontSize: 14, color: "#86909C" }}>{batches.length} total</Text>
          </div>
          <Button size="sm" style={{ background: "#1C1C1C", color: "#fff" }} onClick={openModal}>
            + New Batch
          </Button>
        </Group>

        {/* Filter bar */}
        <Group gap={8}>
          <Select
            size="sm"
            placeholder="Status"
            clearable
            data={["queued", "running", "completed", "errored", "cancelled"].map((s) => ({ value: s, label: s }))}
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ width: 150 }}
          />
          <Button variant="transparent" size="sm" c="#86909C" onClick={load}>
            ↻ Refresh
          </Button>
        </Group>

        {/* Table */}
        <Box style={{ border: "1px solid #E5E6EB", borderRadius: 8, overflow: "hidden" }}>
          <ScrollArea>
            <Table highlightOnHover>
              <Table.Thead style={{ background: "#F7F8FA" }}>
                <Table.Tr>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Tag</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Version</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Scenarios</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Concurrency</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Success Rate</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Status</Table.Th>
                  <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Started</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {loading && (
                  <Table.Tr>
                    <Table.Td colSpan={7}>
                      <Group justify="center" py="lg">
                        <Loader size="sm" />
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                )}
                {!loading && filtered.length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={7}>
                      <Text size="sm" c="#86909C" ta="center" py="xl">
                        No batch runs yet.{" "}
                        <Text component="span" style={{ cursor: "pointer", color: "#011EE6" }} onClick={openModal}>
                          Start one →
                        </Text>
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                )}
                {filtered.map((b) => {
                  const st = STATUS_STYLE[b.status] ?? STATUS_STYLE.queued;
                  const sr = b.aggregate?.successRate;
                  return (
                    <Table.Tr
                      key={b.id}
                      style={{ cursor: "pointer" }}
                      onClick={() => router.push(`/batches/${b.id}`)}
                    >
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>{b.tag || "—"}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909C" }}>{b.agentVersion}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>{b.scenarioIds.length}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>{b.concurrency}</Text>
                      </Table.Td>
                      <Table.Td>
                        {sr != null ? (
                          <BotimTag
                            bg={sr >= 0.9 ? "#EAFAEE" : sr >= 0.7 ? "#FFF4EA" : "#FFECEC"}
                            color={sr >= 0.9 ? "#30D158" : sr >= 0.7 ? "#FF9230" : "#FF4245"}
                          >
                            {Math.round(sr * 100)}%
                          </BotimTag>
                        ) : (
                          <Text style={{ fontSize: 12, color: "#86909C" }}>—</Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <BotimTag bg={st.bg} color={st.color}>
                          {b.status}
                        </BotimTag>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>
                          {new Date(b.startedAt).toLocaleString()}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Box>
      </Stack>
    </>
  );
}
