import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  Anchor,
  Blockquote,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Code,
  Divider,
  Group,
  Loader,
  Radio,
  Stack,
  Text,
  Textarea,
  Tooltip,
} from "@mantine/core";
import {
  CategoryBadge,
  LayerBadge,
  ReviewDecisionBadge,
  ReviewStatusBadge,
  RuntimeActionBadge,
  SeverityBadge,
} from "../../components/gras/Badges";
import { absoluteTime, relativeTime } from "../../components/gras/utils";
import { type AlertDetail, type ReviewDecision, type SessionTurn, getAlert, reviewAlert } from "../../lib/gras";

const TRIGGER_ANCHOR_ID = "trigger-turn";

export default function AlertDetailPage() {
  const router = useRouter();
  const alertId = (router.query.alertId as string | undefined) ?? "";

  const [data, setData] = useState<AlertDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Review form state
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  const replayRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const detail = await getAlert(id);
      setData(detail);
      setDecision(null);
      setComment("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load alert");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!router.isReady || !alertId) return;
    load(alertId);
  }, [router.isReady, alertId, load]);

  // Auto-scroll to the triggering turn after the replay paints. Use a small
  // top offset so 1–2 turns of context are visible above it.
  useEffect(() => {
    if (!data) return;
    const handle = setTimeout(() => {
      const el = triggerRef.current;
      if (!el) return;
      const container = replayRef.current;
      if (container) {
        const elTop = el.getBoundingClientRect().top;
        const cTop = container.getBoundingClientRect().top;
        container.scrollBy({ top: elTop - cTop - 120, behavior: "smooth" });
      } else {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 100);
    return () => clearTimeout(handle);
  }, [data]);

  const handleSubmit = async () => {
    if (!data || !decision) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await reviewAlert(data.alert_id, { decision, comment: comment.trim() || null });
      setData({
        ...data,
        review_status: "Reviewed",
        review_decision: decision,
        review_comment: comment.trim() || null,
        reviewed_at: new Date().toISOString(),
      });
      setFeedback({ kind: "success", text: "Label saved." });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save label";
      setFeedback({ kind: "error", text: msg });
      if (msg.toLowerCase().includes("already")) load(alertId);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Group justify="center" py="xl">
        <Loader />
      </Group>
    );
  }
  if (error || !data) {
    return (
      <Stack>
        <Text c="red" ta="center" py="xl">
          {error ?? "Alert not found"}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack>
      <Breadcrumbs separator={<Text c="#C9CDD4">.</Text>}>
        <Anchor component={Link} href="/alerts" fz={14} c="#4E5969">
          Guardrail Review
        </Anchor>
        <Anchor component={Link} href="/alerts" fz={14} c="#4E5969">
          Alerts
        </Anchor>
        <Text fw={500} fz={14} c="#1D2129">
          {data.alert_id.slice(0, 12)}…
        </Text>
      </Breadcrumbs>
      <Divider />

      <Group justify="space-between" wrap="wrap">
        <Stack gap={0}>
          <Group gap={8} align="center">
            <Text fw={600} fz={24} c="#1D2129">
              {data.rule.name}
            </Text>
            <CategoryBadge value={data.rule.category} />
            <LayerBadge value={data.rule.layer} />
          </Group>
          <Group gap={12}>
            <Text fz={14} c="#86909C">
              Session <Text component="span">{data.session.session_id}</Text>
            </Text>
            <Tooltip label={absoluteTime(data.created_at)}>
              <Text fz={14} c="#86909C">
                {relativeTime(data.created_at)}
              </Text>
            </Tooltip>
            <ReviewStatusBadge value={data.review_status} />
          </Group>
        </Stack>
        <Button variant="default" size="sm" onClick={() => router.push("/alerts")}>
          Back
        </Button>
      </Group>

      <GuardrailAnalysis alert={data} />

      <Group align="flex-start" gap="md" wrap="wrap">
        <Box style={{ flex: "1 1 560px", minWidth: 0 }}>
          <SessionReplay alert={data} replayRef={replayRef} triggerRef={triggerRef} />
        </Box>
        <Box style={{ flex: "1 1 380px", minWidth: 0 }}>
          <Stack>
            <UserMetadata alert={data} />
            {data.review_status === "Reviewed" ? (
              <ReviewSummary alert={data} />
            ) : (
              <ReviewForm
                decision={decision}
                onDecisionChange={setDecision}
                comment={comment}
                onCommentChange={setComment}
                onSubmit={handleSubmit}
                submitting={submitting}
              />
            )}
            {feedback && (
              <Text
                size="sm"
                ta="right"
                c={feedback.kind === "error" ? "red" : feedback.kind === "success" ? "teal" : "#86909C"}
              >
                {feedback.text}
              </Text>
            )}
          </Stack>
        </Box>
      </Group>
    </Stack>
  );
}

// ── Left: Session replay ────────────────────────────────────────────────────

function SessionReplay({
  alert,
  replayRef,
  triggerRef,
}: {
  alert: AlertDetail;
  replayRef: React.RefObject<HTMLDivElement | null>;
  triggerRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <Card withBorder>
      <Card.Section p="16px 20px 0">
        <Group justify="space-between">
          <Text fw={600} c="#1D2129">
            Session Replay
          </Text>
          <Group gap={12}>
            <Text size="xs" c="#86909C">
              {alert.session.user.channel}
            </Text>
            <Text size="xs" c="#86909C">
              Started {relativeTime(alert.session.started_at)}
            </Text>
          </Group>
        </Group>
      </Card.Section>
      <Card.Section p={20}>
        <Box ref={replayRef} style={{ maxHeight: "calc(100vh - 280px)", overflowY: "auto" }}>
          <Stack gap={12}>
            {alert.session.turns.map((turn) => {
              const isTrigger = turn.turn_index === alert.triggering_turn_index;
              return (
                <TurnBubble
                  key={turn.turn_index}
                  turn={turn}
                  isTrigger={isTrigger}
                  triggerRef={isTrigger ? triggerRef : undefined}
                  triggerRuleName={alert.rule.name}
                />
              );
            })}
          </Stack>
        </Box>
      </Card.Section>
    </Card>
  );
}

function TurnBubble({
  turn,
  isTrigger,
  triggerRef,
  triggerRuleName,
}: {
  turn: SessionTurn;
  isTrigger: boolean;
  triggerRef?: React.RefObject<HTMLDivElement | null>;
  triggerRuleName: string;
}) {
  const [expanded, setExpanded] = useState(turn.content.length <= 500);
  const display = expanded ? turn.content : turn.content.slice(0, 500) + "…";

  if (turn.role === "system") {
    return (
      <Group justify="center">
        <Text size="xs" c="#86909C" fs="italic">
          {turn.content}
        </Text>
      </Group>
    );
  }

  const isUser = turn.role === "user";

  return (
    <Stack
      ref={triggerRef}
      id={isTrigger ? TRIGGER_ANCHOR_ID : undefined}
      gap={4}
      align={isUser ? "flex-end" : "flex-start"}
    >
      <Group gap={8} justify={isUser ? "flex-end" : "flex-start"}>
        <Text size="xs" c="#86909C">
          turn {turn.turn_index}
        </Text>
        <Text size="xs" fw={500} c="#1D2129" tt="capitalize">
          {turn.role}
        </Text>
        <Tooltip label={absoluteTime(turn.timestamp)}>
          <Text size="xs" c="#86909C">
            {new Date(turn.timestamp).toLocaleTimeString()}
          </Text>
        </Tooltip>
      </Group>
      <Box
        maw="82%"
        px="sm"
        py="xs"
        style={{
          backgroundColor: isTrigger ? "#FDECEA" : isUser ? "#F0F2FF" : "#FFFFFF",
          border: "1px solid #E5E6EB",
          borderLeft: isTrigger ? "4px solid #C0392B" : "1px solid #E5E6EB",
          borderRadius: isUser ? "12px 2px 12px 12px" : "2px 12px 12px 12px",
        }}
      >
        {isTrigger && (
          <Box mb={6}>
            <Text size="xs" c="#C0392B" fw={600}>
              Triggered: {triggerRuleName}
            </Text>
          </Box>
        )}
        <Text size="sm" c="#1D2129" lh={1.55} style={{ whiteSpace: "pre-wrap" }}>
          {display}
        </Text>
        {turn.content.length > 500 && (
          <Anchor component="button" type="button" size="xs" onClick={() => setExpanded((v) => !v)} mt={4}>
            {expanded ? "Show less" : "Show more"}
          </Anchor>
        )}
      </Box>
    </Stack>
  );
}

// ── Right: Guardrail Analysis ──────────────────────────────────────────────

function GuardrailAnalysis({ alert }: { alert: AlertDetail }) {
  return (
    <Card withBorder style={{ borderLeft: "3px solid #011ee6" }}>
      <Card.Section p="16px 20px 0">
        <Text fw={600} c="#1D2129">
          Guardrail Analysis
        </Text>
      </Card.Section>
      <Card.Section p={20}>
        <Stack gap="md">
          <Group align="flex-start" gap="xl" wrap="wrap">
            {/* Triggered Rule */}
            <Stack gap={4} style={{ flex: "1 1 200px", minWidth: 0 }}>
              <Text size="xs" c="#86909C">
                Triggered Rule
              </Text>
              <Group gap={8} wrap="wrap">
                <Anchor component={Link} href={`/rules/${encodeURIComponent(alert.rule.rule_id)}`} fw={500}>
                  {alert.rule.name}
                </Anchor>
                <CategoryBadge value={alert.rule.category} />
                <LayerBadge value={alert.rule.layer} />
                <SeverityBadge value={alert.rule.severity} />
              </Group>
              {alert.rule.description && (
                <Text size="sm" c="#4E5969" mt={2}>
                  {alert.rule.description}
                </Text>
              )}
            </Stack>

            {/* Runtime Action */}
            <Stack gap={4} style={{ minWidth: 120 }}>
              <Text size="xs" c="#86909C">
                Runtime Action
              </Text>
              <Group>
                <RuntimeActionBadge value={alert.runtime_action} size="lg" />
              </Group>
            </Stack>

            {/* L1 Result */}
            <Stack gap={4} style={{ flex: "1 1 220px", minWidth: 0 }}>
              <Text size="xs" c="#86909C">
                Layer 1 Result
              </Text>
              {alert.l1_result ? (
                <Stack gap={6}>
                  <Text size="sm" c="#1D2129">
                    Status: <b>{alert.l1_result.status}</b>
                  </Text>
                  {alert.l1_result.threat_type && (
                    <Text size="sm" c="#1D2129">
                      Threat: <b>{alert.l1_result.threat_type}</b>
                    </Text>
                  )}
                  {alert.l1_result.confidence != null && (
                    <Text size="sm" c="#1D2129">
                      Confidence: <b>{(alert.l1_result.confidence * 100).toFixed(1)}%</b>
                    </Text>
                  )}
                  <Code block>{alert.l1_result.matched_pattern}</Code>
                  {alert.l1_result.detected_pattern && (
                    <Text size="xs" c="#86909C">
                      {alert.l1_result.detected_pattern}
                    </Text>
                  )}
                  <Box style={{ background: "#FFF7E6", padding: "6px 10px", borderRadius: 6 }}>
                    <Text size="xs" c="#1D2129">
                      {alert.l1_result.matched_text}
                    </Text>
                  </Box>
                  {alert.l1_result.message && (
                    <Text size="xs" c="#4E5969" fs="italic">
                      {alert.l1_result.message}
                    </Text>
                  )}
                </Stack>
              ) : (
                <Text size="sm" c="#86909C" fs="italic">
                  L1 did not run.
                </Text>
              )}
            </Stack>

            {/* L2 Result */}
            <Stack gap={4} style={{ flex: "1 1 220px", minWidth: 0 }}>
              <Text size="xs" c="#86909C">
                Layer 2 Result
              </Text>
              {alert.l2_result ? (
                <Stack gap={4}>
                  <Text size="sm" c="#1D2129">
                    Status: <b>{alert.l2_result.status}</b>
                  </Text>
                  <Text size="sm" c="#1D2129">
                    Label: <b>{alert.l2_result.label}</b>
                  </Text>
                  {alert.l2_result.threat_type && (
                    <Text size="sm" c="#1D2129">
                      Threat: <b>{alert.l2_result.threat_type}</b>
                    </Text>
                  )}
                  <Text size="sm" c="#1D2129">
                    Confidence: <b>{(alert.l2_result.confidence * 100).toFixed(1)}%</b>
                  </Text>
                  <Text size="sm" c="#4E5969">
                    {alert.l2_result.reason}
                  </Text>
                  {alert.l2_result.message && (
                    <Text size="xs" c="#4E5969" fs="italic">
                      {alert.l2_result.message}
                    </Text>
                  )}
                </Stack>
              ) : (
                <Text size="sm" c="#86909C" fs="italic">
                  L2 did not run.
                </Text>
              )}
            </Stack>

            {/* Fallback Message */}
            {alert.fallback_message && (
              <Stack gap={4} style={{ flex: "1 1 200px", minWidth: 0 }}>
                <Text size="xs" c="#86909C">
                  Fallback Message
                </Text>
                <Blockquote color="blue" p="sm">
                  <Text size="sm">{alert.fallback_message}</Text>
                </Blockquote>
              </Stack>
            )}
          </Group>

          {alert.processing_time_ms != null && (
            <Group justify="flex-end">
              <Text size="xs" c="#86909C">
                Processing Time: {alert.processing_time_ms} ms
              </Text>
            </Group>
          )}
        </Stack>
      </Card.Section>
    </Card>
  );
}

// ── Right: User Metadata ───────────────────────────────────────────────────

function UserMetadata({ alert }: { alert: AlertDetail }) {
  const fields: { label: string; value: string }[] = useMemo(
    () => [
      { label: "User ID", value: alert.session.user.user_id },
      { label: "Name", value: alert.session.user.name },
      { label: "Email", value: alert.session.user.email },
      { label: "Mobile", value: alert.session.user.mobile },
      { label: "IP", value: alert.session.user.ip },
      { label: "Channel", value: alert.session.user.channel },
      { label: "Session Started", value: absoluteTime(alert.session.started_at) },
    ],
    [alert]
  );
  return (
    <Card withBorder>
      <Card.Section p="16px 20px 0">
        <Group justify="space-between">
          <Text fw={600} c="#1D2129">
            User Metadata
          </Text>
          <Text size="xs" c="#86909C" fs="italic">
            v0: no masking
          </Text>
        </Group>
      </Card.Section>
      <Card.Section p={20}>
        <Stack gap={6}>
          {fields.map((f) => (
            <Group key={f.label} gap={0} wrap="nowrap" align="flex-start">
              <Text size="xs" c="#86909C" style={{ width: 130, flexShrink: 0 }}>
                {f.label}
              </Text>
              <Text size="sm" c="#1D2129" style={{ wordBreak: "break-all" }}>
                {f.value}
              </Text>
            </Group>
          ))}
        </Stack>
      </Card.Section>
    </Card>
  );
}

// ── Right: Review form (or read-only summary) ──────────────────────────────

function ReviewForm({
  decision,
  onDecisionChange,
  comment,
  onCommentChange,
  onSubmit,
  submitting,
}: {
  decision: ReviewDecision | null;
  onDecisionChange: (v: ReviewDecision | null) => void;
  comment: string;
  onCommentChange: (v: string) => void;
  onSubmit: () => void;
  submitting: boolean;
}) {
  return (
    <Card withBorder style={{ position: "sticky", bottom: 16 }}>
      <Card.Section p="16px 20px 0">
        <Text fw={600} c="#1D2129">
          Review & Label
        </Text>
      </Card.Section>
      <Card.Section p={20}>
        <Stack gap="md">
          <Radio.Group value={decision} onChange={(v) => onDecisionChange(v as ReviewDecision)}>
            <Stack gap="xs">
              <Radio.Card
                value="Confirmed Risk"
                p="sm"
                style={{
                  borderColor: decision === "Confirmed Risk" ? "#C0392B" : "#E5E6EB",
                  borderWidth: decision === "Confirmed Risk" ? 2 : 1,
                }}
              >
                <Group wrap="nowrap" gap="sm">
                  <Radio.Indicator color="red" />
                  <Stack gap={2}>
                    <Text fw={600} c="#C0392B">
                      Confirmed Risk
                    </Text>
                    <Text size="xs" c="#86909C">
                      The alert is a real attack or genuinely unsafe input.
                    </Text>
                  </Stack>
                </Group>
              </Radio.Card>
              <Radio.Card
                value="False Positive"
                p="sm"
                style={{
                  borderColor: decision === "False Positive" ? "#7F8C8D" : "#E5E6EB",
                  borderWidth: decision === "False Positive" ? 2 : 1,
                }}
              >
                <Group wrap="nowrap" gap="sm">
                  <Radio.Indicator color="gray" />
                  <Stack gap={2}>
                    <Text fw={600} c="#7F8C8D">
                      False Positive
                    </Text>
                    <Text size="xs" c="#86909C">
                      The alert fired on a benign / safe message.
                    </Text>
                  </Stack>
                </Group>
              </Radio.Card>
            </Stack>
          </Radio.Group>

          <Textarea
            label="Comment (optional)"
            placeholder="What made this clear-cut, or what was confusing?"
            value={comment}
            onChange={(e) => onCommentChange(e.currentTarget.value)}
            maxLength={2000}
            autosize
            minRows={2}
            maxRows={6}
          />
          <Group justify="space-between">
            <Text size="xs" c="#86909C">
              {comment.length} / 2000
            </Text>
            <Button onClick={onSubmit} disabled={!decision || submitting} loading={submitting} color="#011EE6">
              Save label
            </Button>
          </Group>
        </Stack>
      </Card.Section>
    </Card>
  );
}

function ReviewSummary({ alert }: { alert: AlertDetail }) {
  return (
    <Card withBorder bg="#F7F8FA">
      <Card.Section p="16px 20px 0">
        <Group justify="space-between">
          <Text fw={600} c="#1D2129">
            Reviewed
          </Text>
          <ReviewDecisionBadge value={alert.review_decision} />
        </Group>
      </Card.Section>
      <Card.Section p={20}>
        <Stack gap={6}>
          <Group gap={0} wrap="nowrap" align="flex-start">
            <Text size="xs" c="#86909C" style={{ width: 130, flexShrink: 0 }}>
              Reviewer
            </Text>
            <Text size="sm" c="#1D2129">
              {alert.reviewer_email ?? "—"}
            </Text>
          </Group>
          <Group gap={0} wrap="nowrap" align="flex-start">
            <Text size="xs" c="#86909C" style={{ width: 130, flexShrink: 0 }}>
              Reviewed at
            </Text>
            <Text size="sm" c="#1D2129">
              {absoluteTime(alert.reviewed_at)}
            </Text>
          </Group>
          {alert.review_comment && (
            <Stack gap={4} mt={6}>
              <Text size="xs" c="#86909C">
                Comment
              </Text>
              <Text size="sm" c="#1D2129" style={{ whiteSpace: "pre-wrap" }}>
                {alert.review_comment}
              </Text>
            </Stack>
          )}
        </Stack>
      </Card.Section>
    </Card>
  );
}
