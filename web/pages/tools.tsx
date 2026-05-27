import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";

const MCP_RELOAD_URL = "/api/v1/agent/admin/reload/mcp";
const SKILLS_RELOAD_URL = "/api/v1/agent/admin/reload/skills";

// Persist last reload results so they survive navigating away and back.
const MCP_STORAGE_KEY = "tools.mcp";
const SKILLS_STORAGE_KEY = "tools.skills";

function readStore<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota / serialization errors */
  }
}

interface McpReloadResponse {
  status: string;
  tools_reloaded: number;
  tools: string[];
}

interface SkillsReloadResponse {
  status: string;
  skills_reloaded: number;
  skills: Record<string, string>;
}

function nowLabel(): string {
  return new Date().toLocaleString();
}

export default function ToolsPage() {
  // MCP state
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [tools, setTools] = useState<string[] | null>(null);
  const [mcpReloadedAt, setMcpReloadedAt] = useState<string | null>(null);
  const [toolFilter, setToolFilter] = useState("");

  // Skills state
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [skills, setSkills] = useState<Record<string, string> | null>(null);
  const [skillsReloadedAt, setSkillsReloadedAt] = useState<string | null>(null);

  // Hydrate from localStorage on mount so results persist across navigation.
  useEffect(() => {
    const mcp = readStore<{ tools: string[]; reloadedAt: string }>(MCP_STORAGE_KEY);
    if (mcp) {
      setTools(mcp.tools);
      setMcpReloadedAt(mcp.reloadedAt);
    }
    const sk = readStore<{ skills: Record<string, string>; reloadedAt: string }>(SKILLS_STORAGE_KEY);
    if (sk) {
      setSkills(sk.skills);
      setSkillsReloadedAt(sk.reloadedAt);
    }
  }, []);

  const reloadMcp = async () => {
    setMcpLoading(true);
    setMcpError(null);
    try {
      const resp = await fetch(MCP_RELOAD_URL, { method: "POST" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data: McpReloadResponse = await resp.json();
      const reloadedAt = nowLabel();
      const toolList = data.tools ?? [];
      setTools(toolList);
      setMcpReloadedAt(reloadedAt);
      writeStore(MCP_STORAGE_KEY, { tools: toolList, reloadedAt });
    } catch (e) {
      setMcpError(e instanceof Error ? e.message : "Failed to reload MCP");
    } finally {
      setMcpLoading(false);
    }
  };

  const reloadSkills = async () => {
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const resp = await fetch(SKILLS_RELOAD_URL, { method: "POST" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data: SkillsReloadResponse = await resp.json();
      const reloadedAt = nowLabel();
      const skillMap = data.skills ?? {};
      setSkills(skillMap);
      setSkillsReloadedAt(reloadedAt);
      writeStore(SKILLS_STORAGE_KEY, { skills: skillMap, reloadedAt });
    } catch (e) {
      setSkillsError(e instanceof Error ? e.message : "Failed to reload skills");
    } finally {
      setSkillsLoading(false);
    }
  };

  const filteredTools = tools
    ? tools.filter((t) => t.toLowerCase().includes(toolFilter.toLowerCase()))
    : [];
  const skillEntries = skills ? Object.entries(skills) : [];

  return (
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Text fw={400} fz={14} c="#4E5969">
          Playground
        </Text>
        <Text fw={500} fz={14} c="#1D2129">
          Tools
        </Text>
      </Breadcrumbs>
      <Divider />

      <Stack gap={0}>
        <Text fw={600} fz={24} c="#1D2129">
          Tools & Skills
        </Text>
        <Text fw={400} fz={14} c="#86909C">
          Hot-reload the agent without restarting. Reloading MCP reconnects every configured server and rebuilds
          the tool map; reloading skills re-scans the skills directory.
        </Text>
      </Stack>

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
        {/* ── MCP Tools ───────────────────────────────────────────── */}
        <Card withBorder>
          <Card.Section p="16px 20px">
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Text fw={600} fz={16} c="#1D2129">
                  MCP Tools
                </Text>
                <Text fz={13} c="#86909C">
                  Re-read mcp_servers.json, reconnect servers, rebuild the unified tool map, recompile the graph.
                </Text>
              </Stack>
              <Button
                style={{ background: "#1c1c1c", color: "#fff", border: "none" }}
                onClick={reloadMcp}
                loading={mcpLoading}
              >
                Reload MCP
              </Button>
            </Group>
          </Card.Section>
          <Divider />
          <Card.Section p="16px 20px">
            {mcpError && (
              <Alert color="red" variant="light" mb={12}>
                {mcpError}
              </Alert>
            )}
            {!tools && !mcpLoading && !mcpError && (
              <Text c="#86909C" size="sm" ta="center" py="lg">
                Click <b>Reload MCP</b> to reconnect servers and list the current tools.
              </Text>
            )}
            {mcpLoading && (
              <Group justify="center" py="lg">
                <Loader size="sm" />
                <Text c="#86909C" size="sm">
                  Reconnecting MCP servers…
                </Text>
              </Group>
            )}
            {tools && !mcpLoading && (
              <Stack gap={10}>
                <Group gap={8}>
                  <Badge color="dark" variant="light">
                    {tools.length} tools
                  </Badge>
                  {mcpReloadedAt && (
                    <Text fz={12} c="#86909C">
                      reloaded {mcpReloadedAt}
                    </Text>
                  )}
                </Group>
                <TextInput
                  placeholder="Filter tools"
                  value={toolFilter}
                  onChange={(e) => setToolFilter(e.currentTarget.value)}
                  size="xs"
                />
                <ScrollArea.Autosize mah={360}>
                  <Group gap={6}>
                    {filteredTools.map((t) => (
                      <Badge key={t} variant="outline" color="gray" style={{ textTransform: "none" }}>
                        {t}
                      </Badge>
                    ))}
                    {filteredTools.length === 0 && (
                      <Text c="#86909C" size="sm">
                        No tools match “{toolFilter}”.
                      </Text>
                    )}
                  </Group>
                </ScrollArea.Autosize>
              </Stack>
            )}
          </Card.Section>
        </Card>

        {/* ── Skills ──────────────────────────────────────────────── */}
        <Card withBorder>
          <Card.Section p="16px 20px">
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Text fw={600} fz={16} c="#1D2129">
                  Skills
                </Text>
                <Text fz={13} c="#86909C">
                  Re-scan api/skills/local/ and re-validate each skill&apos;s declared tools. Does not touch MCP.
                </Text>
              </Stack>
              <Button
                style={{ background: "#1c1c1c", color: "#fff", border: "none" }}
                onClick={reloadSkills}
                loading={skillsLoading}
              >
                Reload Skills
              </Button>
            </Group>
          </Card.Section>
          <Divider />
          <Card.Section p="16px 20px">
            {skillsError && (
              <Alert color="red" variant="light" mb={12}>
                {skillsError}
              </Alert>
            )}
            {!skills && !skillsLoading && !skillsError && (
              <Text c="#86909C" size="sm" ta="center" py="lg">
                Click <b>Reload Skills</b> to re-scan and list the current skills.
              </Text>
            )}
            {skillsLoading && (
              <Group justify="center" py="lg">
                <Loader size="sm" />
                <Text c="#86909C" size="sm">
                  Re-scanning skills…
                </Text>
              </Group>
            )}
            {skills && !skillsLoading && (
              <Stack gap={10}>
                <Group gap={8}>
                  <Badge color="dark" variant="light">
                    {skillEntries.length} skills
                  </Badge>
                  {skillsReloadedAt && (
                    <Text fz={12} c="#86909C">
                      reloaded {skillsReloadedAt}
                    </Text>
                  )}
                </Group>
                <ScrollArea.Autosize mah={400}>
                  <Table striped highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Skill</Table.Th>
                        <Table.Th>Description</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {skillEntries.map(([name, desc]) => (
                        <Table.Tr key={name}>
                          <Table.Td>
                            <Text size="sm" fw={500} c="#1D2129" style={{ whiteSpace: "nowrap" }}>
                              {name}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="#4E5969">
                              {desc}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
              </Stack>
            )}
          </Card.Section>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
