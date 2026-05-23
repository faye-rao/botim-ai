import { useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Box,
  Button,
  Group,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { saveCustomScenario, type Scenario, type ScenarioTurn, type SuccessCriteria } from "../lib/scenarios";

// ── Types ────────────────────────────────────────────────────────────────────

export type SaveSourceChannel = "chat" | "voice" | "call" | "email";

export interface SaveSourceMessage {
  role: "bot" | "user";
  channel: SaveSourceChannel;
  text: string;
}

export interface SaveAsScenarioModalProps {
  opened: boolean;
  onClose: () => void;
  /** Messages from the current playground session (chronological). */
  messages: SaveSourceMessage[];
  /** Channel of the current session — used as scenario.channel default. */
  channel: SaveSourceChannel;
  /** ID of the source playground session — stored as Scenario.sourceSessionId. */
  sourceSessionId: string;
  /** User ID used in the session — copied to scenario.userId. */
  userId: string;
  /** Existing categories (for the combobox). */
  existingCategories: string[];
  /** Optional: base scenario name to suffix as " (variant)". */
  baseScenarioName?: string;
  /** Called after a successful save with the new scenario, plus the chosen action. */
  onSaved: (scenario: Scenario, action: "view" | "run") => void;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function normalizeChannel(ch: SaveSourceChannel): Scenario["channel"] {
  return ch === "call" ? "voice" : ch;
}

function nowStamp() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseEmailText(text: string): { subject: string; body: string } | null {
  const match = text.match(/^\[Email\] Subject: (.*?)\n\n([\s\S]*)$/);
  if (!match) return null;
  return { subject: match[1].trim(), body: match[2].trim() };
}

function buildDraft(
  messages: SaveSourceMessage[],
  channel: SaveSourceChannel
): { initialInput: string; turns: ScenarioTurn[] } {
  const userMsgs = messages.filter((m) => m.role === "user");
  if (userMsgs.length === 0) return { initialInput: "", turns: [] };

  const initialInput = userMsgs[0].text;
  const turns: ScenarioTurn[] = userMsgs.slice(1).map((m, i) => {
    const turn: ScenarioTurn = { index: i + 1, waitFor: "agent_done" };
    if (channel === "email") {
      const parsed = parseEmailText(m.text);
      if (parsed) turn.email = parsed;
      else turn.text = m.text;
    } else {
      turn.text = m.text;
    }
    return turn;
  });
  return { initialInput, turns };
}

// ── Component ────────────────────────────────────────────────────────────────

export default function SaveAsScenarioModal({
  opened,
  onClose,
  messages,
  channel,
  sourceSessionId,
  userId,
  existingCategories,
  baseScenarioName,
  onSaved,
}: SaveAsScenarioModalProps) {
  const draft = useMemo(() => buildDraft(messages, channel), [messages, channel]);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [difficulty, setDifficulty] = useState<Scenario["difficulty"]>("medium");
  const [tags, setTags] = useState<string[]>([]);
  const [scriptedTurns, setScriptedTurns] = useState<ScenarioTurn[]>([]);
  const [criteriaType, setCriteriaType] = useState<SuccessCriteria["type"]>("manual");
  const [criteriaRule, setCriteriaRule] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (!opened) return;
    setName(baseScenarioName ? `${baseScenarioName} (variant)` : `Custom — ${nowStamp()}`);
    setDescription("");
    setCategory("");
    setDifficulty("medium");
    setTags([]);
    setScriptedTurns(draft.turns);
    setCriteriaType("manual");
    setCriteriaRule("");
    setError(null);
  }, [opened, draft, baseScenarioName]);

  const handleTurnTextChange = (idx: number, value: string) => {
    setScriptedTurns((prev) => prev.map((t, i) => (i === idx ? { ...t, text: value } : t)));
  };

  const handleDeleteTurn = (idx: number) => {
    setScriptedTurns((prev) => prev.filter((_, i) => i !== idx).map((t, i) => ({ ...t, index: i + 1 })));
  };

  const handleSave = (action: "view" | "run") => {
    if (!name.trim()) return setError("Name is required");
    if (name.length > 80) return setError("Name must be ≤ 80 chars");
    if (description.length > 500) return setError("Description must be ≤ 500 chars");
    if (!category.trim()) return setError("Category is required");
    if (!draft.initialInput) return setError("Session has no user messages — nothing to save");
    if (criteriaType !== "manual" && !criteriaRule.trim()) {
      return setError("Success criteria rule is required when type is regex or json_path");
    }

    // Validate scripted turns vs channel
    const scenarioChannel = normalizeChannel(channel);
    for (const t of scriptedTurns) {
      if (!t.text && !t.email && !t.dtmf) {
        return setError(`Turn ${t.index} is empty`);
      }
      if (scenarioChannel === "voice" && (t.text || t.email)) {
        return setError(`Voice scenarios only support DTMF turns (turn ${t.index} has text/email)`);
      }
      if (scenarioChannel !== "email" && t.email) {
        return setError(`Turn ${t.index} has email content but channel is ${scenarioChannel}`);
      }
    }

    const scenario: Scenario = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      description: description.trim(),
      channel: scenarioChannel,
      category: category.trim(),
      difficulty,
      userId,
      initialInput: draft.initialInput,
      tags: tags.length > 0 ? tags : undefined,
      scriptedTurns: scriptedTurns.length > 0 ? scriptedTurns : undefined,
      sourceSessionId,
      successCriteria:
        criteriaType !== "manual" && criteriaRule.trim()
          ? { type: criteriaType, rule: criteriaRule.trim() }
          : criteriaType === "manual"
            ? { type: "manual", rule: "" }
            : undefined,
    };

    saveCustomScenario(scenario);
    onSaved(scenario, action);
    onClose();
  };

  const channelChip = normalizeChannel(channel);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text fw={600} size="sm">
          Save as Scenario
        </Text>
      }
      size="lg"
    >
      <Stack gap={12}>
        {/* Name */}
        <TextInput
          label="Name"
          size="xs"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          maxLength={80}
          required
        />

        {/* Description */}
        <Textarea
          label="Description"
          size="xs"
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          autosize
          minRows={2}
          maxRows={4}
          maxLength={500}
        />

        {/* Channel + Difficulty row */}
        <Group gap={12} grow align="flex-start">
          <Box>
            <Text size="xs" c="#86909C" mb={4}>
              Channel
            </Text>
            <span
              style={{
                background: "#F0F2FF",
                color: "#6D7CFF",
                borderRadius: 4,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 500,
                display: "inline-block",
              }}
            >
              {channelChip}
            </span>
          </Box>
          <Box>
            <Text size="xs" c="#86909C" mb={4}>
              Difficulty
            </Text>
            <SegmentedControl
              size="xs"
              value={difficulty}
              onChange={(v) => setDifficulty(v as Scenario["difficulty"])}
              data={[
                { value: "easy", label: "Easy" },
                { value: "medium", label: "Medium" },
                { value: "hard", label: "Hard" },
              ]}
            />
          </Box>
        </Group>

        {/* Category + Tags */}
        <Group gap={12} grow align="flex-start">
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
          <TagsInput label="Tags" size="xs" placeholder="Type and press Enter" value={tags} onChange={setTags} />
        </Group>

        {/* Initial input preview */}
        <Box>
          <Text size="xs" c="#86909C" mb={4}>
            Initial input (read-only)
          </Text>
          <Box
            style={{
              background: "#F7F9FB",
              border: "1px solid #E5E6EB",
              borderRadius: 6,
              padding: "8px 10px",
              maxHeight: 80,
              overflowY: "auto",
            }}
          >
            <Text size="xs" c="#1D2129" style={{ fontStyle: "italic" }}>
              {draft.initialInput || "(no user messages yet)"}
            </Text>
          </Box>
        </Box>

        {/* Scripted turns */}
        <Box>
          <Group gap={6} mb={4}>
            <Text size="xs" c="#86909C">
              Scripted turns
            </Text>
            <Text size="xs" c="#86909C">
              ·
            </Text>
            <Text size="xs" c="#86909C">
              {scriptedTurns.length} turn{scriptedTurns.length !== 1 ? "s" : ""}
            </Text>
          </Group>
          {scriptedTurns.length === 0 ? (
            <Text size="xs" c="#86909C">
              No additional user turns — single-turn scenario.
            </Text>
          ) : (
            <Stack gap={6}>
              {scriptedTurns.map((t, i) => (
                <Group key={i} gap={6} wrap="nowrap" align="flex-start">
                  <Box
                    style={{
                      background: "#F2F3F5",
                      color: "#86909C",
                      borderRadius: 4,
                      padding: "4px 8px",
                      fontSize: 11,
                      fontWeight: 600,
                      flexShrink: 0,
                      marginTop: 4,
                    }}
                  >
                    #{t.index}
                  </Box>
                  <Textarea
                    size="xs"
                    value={t.text ?? (t.email ? `[Email] ${t.email.subject}\n\n${t.email.body}` : (t.dtmf ?? ""))}
                    onChange={(e) => handleTurnTextChange(i, e.currentTarget.value)}
                    autosize
                    minRows={1}
                    maxRows={3}
                    style={{ flex: 1 }}
                  />
                  <ActionIcon
                    color="red"
                    variant="subtle"
                    size="sm"
                    onClick={() => handleDeleteTurn(i)}
                    style={{ marginTop: 4 }}
                  >
                    ×
                  </ActionIcon>
                </Group>
              ))}
            </Stack>
          )}
        </Box>

        {/* Success criteria */}
        <Box>
          <Text size="xs" c="#86909C" mb={4}>
            Success criteria
          </Text>
          <Group gap={8} align="flex-end">
            <SegmentedControl
              size="xs"
              value={criteriaType}
              onChange={(v) => setCriteriaType(v as SuccessCriteria["type"])}
              data={[
                { value: "manual", label: "Manual" },
                { value: "regex", label: "Regex" },
                { value: "json_path", label: "JSON path" },
              ]}
            />
            {criteriaType !== "manual" && (
              <TextInput
                size="xs"
                placeholder={criteriaType === "regex" ? "e.g. transfer.*completed" : "e.g. $.status"}
                value={criteriaRule}
                onChange={(e) => setCriteriaRule(e.currentTarget.value)}
                style={{ flex: 1 }}
              />
            )}
          </Group>
        </Box>

        {error && (
          <Text size="xs" c="red">
            {error}
          </Text>
        )}

        {/* Footer */}
        <Group justify="flex-end" gap={8} mt={4}>
          <Button
            size="sm"
            variant="default"
            style={{ background: "#F2F3F5", border: "none", color: "#1D2129" }}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            variant="outline"
            style={{ borderColor: "#E5E6EB", color: "#1D2129" }}
            onClick={() => handleSave("view")}
          >
            Save & View
          </Button>
          <Button size="sm" style={{ background: "#1C1C1C", color: "#fff" }} onClick={() => handleSave("run")}>
            Save & Run Again
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
