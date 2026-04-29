import { useState } from "react";
import { Badge, Box, Button, Card, Group, Select, Stack, Text, TextInput } from "@mantine/core";
import Link from "next/link";
import { SCENARIO_LIST, type Scenario } from "../../lib/scenarios";
import { useRouter } from "next/router";

const CHANNEL_STYLE: Record<string, { bg: string; color: string }> = {
  chat:  { bg: "#E6F4FF", color: "#0091FF" },
  voice: { bg: "#EAFAEE", color: "#30D158" },
  email: { bg: "#FFF4EA", color: "#FF9230" },
  any:   { bg: "#F2F3F5", color: "#86909C" },
};

const DIFFICULTY_STYLE: Record<string, { bg: string; color: string }> = {
  easy:   { bg: "#EAFAEE", color: "#30D158" },
  medium: { bg: "#FFF4EA", color: "#FF9230" },
  hard:   { bg: "#FFECEC", color: "#FF4245" },
};

function BotimTag({ bg, color, children }: { bg: string; color: string; children: React.ReactNode }) {
  return (
    <span style={{ background: bg, color, borderRadius: 4, padding: "2px 8px", fontSize: 12, fontWeight: 500, lineHeight: "20px", display: "inline-block", whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

function ScenarioCard({ scenario }: { scenario: Scenario }) {
  const router = useRouter();
  const ch = CHANNEL_STYLE[scenario.channel] ?? CHANNEL_STYLE.any;
  const diff = DIFFICULTY_STYLE[scenario.difficulty] ?? DIFFICULTY_STYLE.medium;

  return (
    <Card style={{ border: "1px solid #E5E6EB", borderRadius: 8, display: "flex", flexDirection: "column", height: "100%" }} p={0}>
      {/* Card header */}
      <Box style={{ padding: "12px 16px", borderBottom: "1px solid #F2F3F5", flexShrink: 0 }}>
        <Group justify="space-between" gap={8} wrap="nowrap">
          <Text style={{ fontSize: 14, fontWeight: 600, color: "#1D2129", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {scenario.name}
          </Text>
          <BotimTag bg={diff.bg} color={diff.color}>{scenario.difficulty}</BotimTag>
        </Group>
      </Box>

      {/* Card body — flex: 1 pushes footer to bottom */}
      <Stack gap={10} style={{ padding: "12px 16px", flex: 1 }}>
        <Text style={{ fontSize: 13, color: "#4E5969", lineHeight: "20px" }}>
          {scenario.description}
        </Text>

        <Box style={{ background: "#F7F9FB", borderRadius: 6, padding: "8px 10px", border: "1px solid #E5E6EB" }}>
          <Text style={{ fontSize: 11, color: "#86909C", marginBottom: 4 }}>Initial message</Text>
          <Text style={{ fontSize: 12, color: "#1D2129", fontStyle: "italic", lineHeight: "18px" }}>
            "{scenario.initialInput}"
          </Text>
        </Box>

        <Group gap={6}>
          <BotimTag bg={ch.bg} color={ch.color}>{scenario.channel}</BotimTag>
          <BotimTag bg="#F0F2FF" color="#6D7CFF">{scenario.category}</BotimTag>
        </Group>
      </Stack>

      {/* Card footer — always at bottom */}
      <Box style={{ padding: "10px 16px", borderTop: "1px solid #F2F3F5", display: "flex", justifyContent: "flex-end", gap: 8, flexShrink: 0 }}>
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
      </Box>
    </Card>
  );
}

export default function ScenariosPage() {
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

  const categories = Array.from(new Set(SCENARIO_LIST.map((s) => s.category)));

  const filtered = SCENARIO_LIST.filter((s) => {
    if (search && !s.name.toLowerCase().includes(search.toLowerCase()) && !s.description.toLowerCase().includes(search.toLowerCase())) return false;
    if (channelFilter && s.channel !== channelFilter) return false;
    if (categoryFilter && s.category !== categoryFilter) return false;
    return true;
  });

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <Group gap={6}>
        <Text style={{ fontSize: 14, color: "#4E5969" }}>Playground</Text>
        <Text style={{ fontSize: 14, color: "#C9CDD4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1D2129" }}>Scenarios</Text>
      </Group>

      {/* Title */}
      <Group justify="space-between" align="flex-start">
        <div>
          <Text style={{ fontSize: 20, fontWeight: 600, color: "#1D2129", marginBottom: 2, lineHeight: "28px" }}>Scenario Catalog</Text>
          <Text style={{ fontSize: 14, color: "#86909C" }}>{filtered.length} scenario{filtered.length !== 1 ? "s" : ""} · read-only in v1</Text>
        </div>
        <Button component={Link} href="/batches" size="sm" style={{ background: "#1C1C1C", color: "#fff" }}>
          Batch Run →
        </Button>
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
          <Button variant="transparent" size="sm" c="#86909C"
            onClick={() => { setSearch(""); setChannelFilter(null); setCategoryFilter(null); }}>
            Clear
          </Button>
        )}
      </Group>

      {/* Card grid */}
      {filtered.length === 0 ? (
        <Text size="sm" c="#86909C" ta="center" py="xl">No scenarios match the current filters.</Text>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 16 }}>
          {filtered.map((s) => <ScenarioCard key={s.id} scenario={s} />)}
        </div>
      )}
    </Stack>
  );
}
