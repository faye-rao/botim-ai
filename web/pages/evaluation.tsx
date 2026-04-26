import { Box, Button, Card, Divider, Group, SegmentedControl, Slider, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";

import Image from "next/image";
import CheckIconSvg from "/public/check-icon.svg";
import AllAgentsIcon from "/public/all-agents-icon.svg";
import HandleGeneralIcon from "/public/handle-general-icon.svg";
import HandleRemittanceIcon from "/public/handle-remittance-icon.svg";
import HandleFaqIcon from "/public/handle-faq-icon.svg";
import ChatOnlyIcon from "/public/chat-only-icon.svg";
import VoiceOnlyIcon from "/public/voice-only-icon.svg";
import BothIcon from "/public/both-icon.svg";
import MetricsCheckIcon from "/public/metrics-check-icon.svg";

const METRICS = [
  { label: "Routing Accuracy", sublabel: "Orchestrator routes to correct agent-tool" },
  { label: "Agent Selection", sublabel: "handle remittance / handle_ faq / handle_general" },
  { label: "Guardrail Triggers", sublabel: "Safety filter activations" },
  { label: "Response Latency", sublabel: "Average response time" },
];

const TARGET_AGENTS = [
  { label: "All Agents", sublabel: "1000+ Prompts", icon: AllAgentsIcon },
  { label: "Handle General", sublabel: "300 prompts", icon: HandleGeneralIcon },
  { label: "Handle Remittance", sublabel: "400 Prompts", icon: HandleRemittanceIcon },
  { label: "Handle FAQ", sublabel: "300 prompts", icon: HandleFaqIcon },
];

const TEST_MODES = [
  { label: "Chat Only", icon: ChatOnlyIcon },
  { label: "Voice Only", icon: VoiceOnlyIcon },
  { label: "Both", icon: BothIcon },
];

interface SelectableCardProps {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function SelectableCard({ selected, onClick, children }: SelectableCardProps) {
  return (
    <Card
      withBorder
      radius={10}
      px={16}
      py={14}
      onClick={onClick}
      style={{
        borderColor: selected ? "#1C7ED6" : "#E5E6EB",
        borderWidth: selected ? 2 : 1,
        cursor: "pointer",
        position: "relative",
        flex: 1,
      }}
    >
      {selected && (
        <div style={{ position: "absolute", top: 0, right: 0 }}>
          <Image src={CheckIconSvg} alt="selected" width={20} height={20} />
        </div>
      )}
      {children}
    </Card>
  );
}

export default function EvaluationPage() {
  const [view, setView] = useState("Config");
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [sampleSize, setSampleSize] = useState(100);
  const [editingSize, setEditingSize] = useState(false);
  const [inputVal, setInputVal] = useState("100");
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedMetrics, setSelectedMetrics] = useState<string[]>([]);

  const toggleMetric = (label: string) =>
    setSelectedMetrics((prev) => (prev.includes(label) ? prev.filter((m) => m !== label) : [...prev, label]));

  const commitInput = () => {
    const n = parseInt(inputVal, 10);
    if (!isNaN(n)) setSampleSize(Math.min(1000, Math.max(10, n)));
    setEditingSize(false);
  };

  return (
    <Stack gap="xl" p="sm" pb={100}>
      {/* ── Header ── */}
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Text fw={600} fz={24} c="#1D2129">
            Agent-as-Tool Evaluation
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            Test Orchestrator routing to agent-tools
          </Text>
        </Stack>
        <SegmentedControl
          value={view}
          onChange={setView}
          data={["Config", "Results", "History"]}
          color="#1C1C1C"
          size="sm"
        />
      </Group>

      {/* ── Target Agent-Tool ── */}
      <Stack gap={12}>
        <Text fw={500} fz={14} c="#1D2129">
          Target Agent-Tool
        </Text>
        <Group grow gap={12}>
          {TARGET_AGENTS.map((agent) => (
            <SelectableCard
              key={agent.label}
              selected={selectedAgent === agent.label}
              onClick={() => setSelectedAgent(agent.label)}
            >
              <Group gap={12} wrap="nowrap">
                <Image src={agent.icon} alt="icon" width={40} height={40} style={{ flexShrink: 0 }} />
                <Stack gap={2}>
                  <Text fw={500} fz={13} c="#1D2129">
                    {agent.label}
                  </Text>
                  <Text fw={400} fz={12} c="#86909C">
                    {agent.sublabel}
                  </Text>
                </Stack>
              </Group>
            </SelectableCard>
          ))}
        </Group>
      </Stack>

      {/* ── Test Mode ── */}
      <Stack gap={12}>
        <Text fw={500} fz={14} c="#1D2129">
          Test Mode
        </Text>
        <Group grow gap={12}>
          {TEST_MODES.map((mode) => (
            <SelectableCard
              key={mode.label}
              selected={selectedMode === mode.label}
              onClick={() => setSelectedMode(mode.label)}
            >
              <Group gap={12} wrap="nowrap">
                <Image src={mode.icon} alt="icon" width={20} height={20} style={{ flexShrink: 0 }} />
                <Text fw={400} fz={13} c="#1D2129">
                  {mode.label}
                </Text>
              </Group>
            </SelectableCard>
          ))}
        </Group>
      </Stack>

      {/* ── Sample Size ── */}
      <Stack gap={12}>
        <Text fw={500} fz={14} c="#1D2129">
          Sample Size
        </Text>
        <Group gap={16} align="center" wrap="nowrap">
          <Stack gap={6} style={{ flex: 1 }}>
            <Slider
              min={10}
              max={1000}
              value={sampleSize}
              onChange={(v) => {
                setSampleSize(v);
                setInputVal(String(v));
              }}
              color="#011EE6"
              size="sm"
              thumbSize={16}
              label={null}
            />
            <Group justify="space-between">
              <Text fz={11} c="#86909C">
                Quick (10)
              </Text>
              <Text fz={11} c="#86909C">
                Full (1000)
              </Text>
            </Group>
          </Stack>

          {/* Editable pill */}
          <Group
            gap={0}
            wrap="nowrap"
            style={{
              border: "1px solid #E5E6EB",
              borderRadius: 8,
              marginBottom: 22,
            }}
          >
            {editingSize ? (
              <input
                ref={inputRef}
                value={inputVal}
                autoFocus
                type="number"
                onChange={(e) => setInputVal(e.target.value)}
                onBlur={commitInput}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitInput();
                  if (e.key === "Escape") setEditingSize(false);
                }}
                style={{
                  width: 71,
                  border: "none",
                  outline: "none",
                  padding: "0 10px",
                  fontSize: 12,
                  fontWeight: 500,
                  color: "#1D2129",
                  background: "#fff",
                  height: "100%",
                }}
              />
            ) : (
              <Text
                fz={12}
                fw={500}
                c="#1D2129"
                px={10}
                style={{ lineHeight: "30px", whiteSpace: "nowrap", cursor: "text", minWidth: 71 }}
                onClick={() => {
                  setInputVal(String(sampleSize));
                  setEditingSize(true);
                }}
              >
                {sampleSize}
              </Text>
            )}
            <Text
              fz={12}
              fw={500}
              c="#86909C"
              px={10}
              style={{
                background: "#F7F8FA",
                borderRight: "1px solid #E5E6EB",
                lineHeight: "30px",
                whiteSpace: "nowrap",
              }}
            >
              prompts
            </Text>
          </Group>
        </Group>
      </Stack>

      {/* ── Metrics to Measure ── */}
      <Stack gap={12}>
        <Text fw={500} fz={14} c="#1D2129">
          Metrics to Measure
        </Text>
        <Group grow gap={12} align="stretch">
          {METRICS.map((metric) => (
            <SelectableCard
              key={metric.label}
              selected={selectedMetrics.includes(metric.label)}
              onClick={() => toggleMetric(metric.label)}
            >
              <Group gap={12} wrap="nowrap" align="flex-start">
                <Image src={MetricsCheckIcon} alt="icon" width={20} height={20} style={{ flexShrink: 0 }} />
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Text fw={500} fz={16} c="#1D2129">
                    {metric.label}
                  </Text>
                  <Text fw={400} fz={14} c="#86909C" style={{ maxWidth: 190 }}>
                    {metric.sublabel}
                  </Text>
                </Stack>
              </Group>
            </SelectableCard>
          ))}
        </Group>
      </Stack>

      {/* ── Footer ── */}
      <Button pos="fixed" bottom="5%" right="2%" color="#011EE6" size="md" radius={8}>
        Start Evaluation
      </Button>
    </Stack>
  );
}
