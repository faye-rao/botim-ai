import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  Button,
  Card,
  Code,
  CopyButton,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import {
  CategoryBadge,
  LayerBadge,
  ReviewDecisionBadge,
  RuleStatusBadge,
  RuntimeActionBadge,
  SeverityBadge,
} from "../../components/gras/Badges";
import { absoluteTime, truncate } from "../../components/gras/utils";
import { type RuleDetail, getRule } from "../../lib/gras";

export default function RuleDetailPage() {
  const router = useRouter();
  const ruleId = (router.query.ruleId as string | undefined) ?? "";

  const [data, setData] = useState<RuleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!router.isReady || !ruleId) return;
    setLoading(true);
    setError(null);
    getRule(ruleId)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load rule"))
      .finally(() => setLoading(false));
  }, [router.isReady, ruleId]);

  if (loading) {
    return (
      <Stack>
        <Group justify="center" py="xl">
          <Loader />
        </Group>
      </Stack>
    );
  }
  if (error || !data) {
    return (
      <Stack>
        <Text style={{ color: "#ff4245", textAlign: "center", padding: "48px 0" }}>
          {error ?? "Rule not found"}
        </Text>
      </Stack>
    );
  }

  const rule = data.rule;

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Link href="/rules" style={{ fontSize: 14, color: "#4e5969", textDecoration: "none" }}>
          Guardrail Review
        </Link>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Link href="/rules" style={{ fontSize: 14, color: "#4e5969", textDecoration: "none" }}>
          Rules
        </Link>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1d2129", fontFamily: "monospace" }}>
          {rule.rule_id}
        </Text>
      </div>

      {/* Page header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <Text
            style={{ fontSize: 20, fontWeight: 600, color: "#1d2129", marginBottom: 2, lineHeight: "28px" }}
          >
            {rule.name}
          </Text>
          <Text style={{ fontSize: 14, color: "#86909c" }}>{rule.description}</Text>
        </div>
        <Button
          variant="outline"
          size="sm"
          style={{ borderColor: "#e5e6eb", color: "#1d2129" }}
          onClick={() => router.push("/rules")}
        >
          Back
        </Button>
      </div>

      {/* Rule Information card */}
      <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #e5e6eb" }}>
          <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Rule Information</Text>
        </div>
        <div style={{ padding: 20 }}>
          <Stack gap="md">
            {/* Metadata fields */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "16px 32px" }}>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>Rule ID</Text>
                <Text style={{ fontSize: 13, color: "#1d2129", fontFamily: "monospace" }}>
                  {rule.rule_id}
                </Text>
              </div>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>Category</Text>
                <CategoryBadge value={rule.category} />
              </div>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>Layer</Text>
                <LayerBadge value={rule.layer} />
              </div>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>Severity</Text>
                <SeverityBadge value={rule.severity} />
              </div>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>Status</Text>
                <RuleStatusBadge value={rule.status} />
              </div>
              <div>
                <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 4 }}>
                  Default Runtime Action
                </Text>
                <RuntimeActionBadge value={rule.default_action} size="md" />
              </div>
            </div>

            {/* Rule Logic */}
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <Text style={{ fontSize: 12, color: "#86909c" }}>Rule Logic</Text>
                <CopyButton value={rule.rule_logic}>
                  {({ copied, copy }) => (
                    <button
                      onClick={copy}
                      style={{
                        background: copied ? "#eafaee" : "#f2f3f5",
                        color: copied ? "#30d158" : "#4e5969",
                        border: "none",
                        borderRadius: 4,
                        padding: "2px 8px",
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: "pointer",
                      }}
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  )}
                </CopyButton>
              </div>
              <Code block>{rule.rule_logic}</Code>
            </div>
          </Stack>
        </div>
      </Card>

      {/* Associated Alerts card */}
      <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid #e5e6eb",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>
            Associated Alerts
          </Text>
          <Text style={{ fontSize: 12, color: "#86909c" }}>
            Showing the most recent {data.recent_alerts.length}
          </Text>
        </div>
        <div>
          {data.recent_alerts.length === 0 && (
            <Text
              style={{ color: "#86909c", fontSize: 14, textAlign: "center", padding: "48px 0" }}
            >
              No alerts have fired for this rule yet.
            </Text>
          )}
          {data.recent_alerts.length > 0 && (
            <ScrollArea>
              <Table highlightOnHover>
                <Table.Thead style={{ background: "#f7f8fa" }}>
                  <Table.Tr>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Timestamp</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500, minWidth: 160 }}>Session</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500, minWidth: 120 }}>User</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Layer</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Runtime Action</Table.Th>
                    <Table.Th style={{ fontSize: 12, color: "#86909c", fontWeight: 500 }}>Decision</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.recent_alerts.map((a) => (
                    <Table.Tr
                      key={a.alert_id}
                      onClick={() => router.push(`/alerts/${encodeURIComponent(a.alert_id)}`)}
                      style={{ cursor: "pointer" }}
                    >
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#86909c" }}>
                          {absoluteTime(a.created_at)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1d2129", fontFamily: "monospace" }}>
                          {truncate(a.session_id, 20)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text style={{ fontSize: 12, color: "#1d2129" }}>
                          {truncate(a.user_id, 16)}
                        </Text>
                      </Table.Td>
                      <Table.Td><LayerBadge value={a.layer} /></Table.Td>
                      <Table.Td><RuntimeActionBadge value={a.runtime_action} /></Table.Td>
                      <Table.Td><ReviewDecisionBadge value={a.review_decision} /></Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </div>
      </Card>
    </Stack>
  );
}
