import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  Anchor,
  Badge,
  Breadcrumbs,
  Card,
  Code,
  CopyButton,
  Divider,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Table,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  CategoryBadge,
  LayerBadge,
  ReviewDecisionBadge,
  ReviewStatusBadge,
  RuleStatusBadge,
  RuntimeActionBadge,
  SeverityBadge,
} from "../../components/gras/Badges";
import { absoluteTime, relativeTime, truncate } from "../../components/gras/utils";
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
        <Text c="red" ta="center" py="xl">
          {error ?? "Rule not found"}
        </Text>
      </Stack>
    );
  }

  const rule = data.rule;

  return (
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Anchor component={Link} href="/rules" fz={14} c="#4E5969">
          Guardrail Review
        </Anchor>
        <Anchor component={Link} href="/rules" fz={14} c="#4E5969">
          Rules
        </Anchor>
        <Text fw={500} fz={14} c="#1D2129" style={{ fontFamily: "monospace" }}>
          {rule.rule_id}
        </Text>
      </Breadcrumbs>
      <Divider />

      <Group justify="space-between" wrap="wrap">
        <Stack gap={0}>
          <Text fw={600} fz={24} c="#1D2129">
            {rule.name}
          </Text>
          <Text fw={400} fz={14} c="#86909C">
            {rule.description}
          </Text>
        </Stack>
      </Group>

      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Text fw={600} c="#1D2129">
            Rule Information
          </Text>
        </Card.Section>
        <Card.Section p={20}>
          <Stack gap="md">
            <Group gap={32} wrap="wrap">
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Rule ID
                </Text>
                <Text size="sm" c="#1D2129" style={{ fontFamily: "monospace" }}>
                  {rule.rule_id}
                </Text>
              </Stack>
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Category
                </Text>
                <CategoryBadge value={rule.category} />
              </Stack>
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Layer
                </Text>
                <LayerBadge value={rule.layer} />
              </Stack>
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Severity
                </Text>
                <SeverityBadge value={rule.severity} />
              </Stack>
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Status
                </Text>
                <RuleStatusBadge value={rule.status} />
              </Stack>
              <Stack gap={4}>
                <Text size="xs" c="#86909C">
                  Default Runtime Action
                </Text>
                <RuntimeActionBadge value={rule.default_action} size="md" />
              </Stack>
            </Group>

            <Stack gap={4}>
              <Group justify="space-between">
                <Text size="xs" c="#86909C">
                  Rule Logic
                </Text>
                <CopyButton value={rule.rule_logic}>
                  {({ copied, copy }) => (
                    <Badge
                      variant="light"
                      color={copied ? "teal" : "blue"}
                      style={{ cursor: "pointer" }}
                      onClick={copy}
                    >
                      {copied ? "Copied" : "Copy"}
                    </Badge>
                  )}
                </CopyButton>
              </Group>
              <Code block style={{ fontFamily: "JetBrains Mono, Consolas, monospace" }}>
                {rule.rule_logic}
              </Code>
            </Stack>
          </Stack>
        </Card.Section>
      </Card>

      <Card withBorder>
        <Card.Section p="16px 20px 0">
          <Group justify="space-between">
            <Text fw={600} c="#1D2129">
              Associated Alerts
            </Text>
            <Text size="xs" c="#86909C">
              Showing the most recent {data.recent_alerts.length}
            </Text>
          </Group>
        </Card.Section>
        <Card.Section p={20}>
          {data.recent_alerts.length === 0 && (
            <Text c="#86909C" size="sm" ta="center" py="xl">
              No alerts have fired for this rule yet.
            </Text>
          )}
          {data.recent_alerts.length > 0 && (
            <ScrollArea>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Timestamp</Table.Th>
                    <Table.Th>Session</Table.Th>
                    <Table.Th>User</Table.Th>
                    <Table.Th>Layer</Table.Th>
                    <Table.Th>Runtime Action</Table.Th>
                    <Table.Th>Review</Table.Th>
                    <Table.Th>Decision</Table.Th>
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
                        <Tooltip label={absoluteTime(a.created_at)}>
                          <Text size="xs" c="#86909C">
                            {relativeTime(a.created_at)}
                          </Text>
                        </Tooltip>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="#1D2129" style={{ fontFamily: "monospace" }}>
                          {truncate(a.session_id, 12)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="#1D2129" style={{ fontFamily: "monospace" }}>
                          {truncate(a.user_id, 12)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <LayerBadge value={a.layer} />
                      </Table.Td>
                      <Table.Td>
                        <RuntimeActionBadge value={a.runtime_action} />
                      </Table.Td>
                      <Table.Td>
                        <ReviewStatusBadge value={a.review_status} />
                      </Table.Td>
                      <Table.Td>
                        <ReviewDecisionBadge value={a.review_decision} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </Card.Section>
      </Card>
    </Stack>
  );
}
