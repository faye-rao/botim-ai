import { useEffect, useState } from "react";
import { Box, Button, Group, ScrollArea, Stack, Table, Text } from "@mantine/core";
import Link from "next/link";
import type { SavedSession } from "../playground";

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

const CHANNEL_STYLE: Record<string, { bg: string; color: string }> = {
  chat: { bg: "#E6F4FF", color: "#0091FF" },
  voice: { bg: "#EAFAEE", color: "#30D158" },
  email: { bg: "#FFF4EA", color: "#FF9230" },
};

export default function SessionsPage() {
  const [sessions, setSessions] = useState<SavedSession[]>([]);

  useEffect(() => {
    try {
      const stored: SavedSession[] = JSON.parse(localStorage.getItem("playground_sessions") ?? "[]");
      setSessions(stored);
    } catch {}
  }, []);

  const handleClear = () => {
    localStorage.removeItem("playground_sessions");
    setSessions([]);
  };

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <Group gap={6}>
        <Text style={{ fontSize: 14, color: "#4E5969" }}>Playground</Text>
        <Text style={{ fontSize: 14, color: "#C9CDD4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1D2129" }}>Sessions</Text>
      </Group>

      {/* Title row */}
      <Group justify="space-between" align="flex-start">
        <div>
          <Text style={{ fontSize: 20, fontWeight: 600, color: "#1D2129", marginBottom: 2, lineHeight: "28px" }}>
            Playground Sessions
          </Text>
          <Text style={{ fontSize: 14, color: "#86909C" }}>
            {sessions.length} saved session{sessions.length !== 1 ? "s" : ""}
          </Text>
        </div>
        <Group gap={8}>
          <Button component={Link} href="/playground" size="sm" style={{ background: "#1C1C1C", color: "#fff" }}>
            + New Session
          </Button>
          {sessions.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              style={{ borderColor: "#E5E6EB", color: "#86909C" }}
              onClick={handleClear}
            >
              Clear All
            </Button>
          )}
        </Group>
      </Group>

      {/* Table card */}
      <Box style={{ border: "1px solid #E5E6EB", borderRadius: 8, overflow: "hidden" }}>
        <ScrollArea>
          <Table highlightOnHover>
            <Table.Thead style={{ background: "#F7F8FA" }}>
              <Table.Tr>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Session ID</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Channel</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Scenario</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Persona</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Version</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Started</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Msgs</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Latency</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Steps</Table.Th>
                <Table.Th style={{ fontSize: 12, color: "#86909C", fontWeight: 500 }}>Evaluation</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {sessions.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={10}>
                    <Text size="sm" c="#86909C" ta="center" py="xl">
                      No sessions yet.{" "}
                      <Text component={Link} href="/playground" c="#011EE6" style={{ textDecoration: "none" }}>
                        Start a playground session
                      </Text>{" "}
                      to see it here.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                sessions.map((s) => {
                  const ch = CHANNEL_STYLE[s.channel] ?? { bg: "#F2F3F5", color: "#86909C" };
                  return (
                    <Table.Tr key={s.id}>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#011EE6", fontFamily: "monospace" }}>{s.id}</Text>
                      </Table.Td>
                      <Table.Td>
                        <BotimTag bg={ch.bg} color={ch.color}>
                          {s.channel}
                        </BotimTag>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>
                          {s.scenarioId ? `Scenario ${s.scenarioId}` : "—"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>{s.persona}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909C" }}>{s.agentVersion}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#4E5969" }}>
                          {new Date(s.startedAt).toLocaleString()}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>{s.messageCount}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>
                          {s.metrics.totalLatencyMs > 0 ? `${(s.metrics.totalLatencyMs / 1000).toFixed(1)}s` : "—"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1D2129" }}>
                          {s.metrics.stepCount > 0 ? s.metrics.stepCount : "—"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {s.evaluation.userSuccess === null ? (
                          <BotimTag bg="#F2F3F5" color="#86909C">
                            —
                          </BotimTag>
                        ) : s.evaluation.userSuccess ? (
                          <BotimTag bg="#EAFAEE" color="#30D158">
                            PASS
                          </BotimTag>
                        ) : (
                          <BotimTag bg="#FFECEC" color="#FF4245">
                            FAIL{s.evaluation.failureReason ? ` · ${s.evaluation.failureReason}` : ""}
                          </BotimTag>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Box>
    </Stack>
  );
}
