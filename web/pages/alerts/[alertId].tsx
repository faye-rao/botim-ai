import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  Box,
  Button,
  Card,
  Code,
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
import {
  type AlertDetail,
  type ReviewDecision,
  type SessionTurn,
  getAlert,
  reviewAlert,
} from "../../lib/gras";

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
        <Text style={{ color: "#ff4245", textAlign: "center", padding: "48px 0" }}>
          {error ?? "Alert not found"}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap={20}>
      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Link href="/alerts" style={{ fontSize: 14, color: "#4e5969", textDecoration: "none" }}>
          Guardrail Review
        </Link>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Link href="/alerts" style={{ fontSize: 14, color: "#4e5969", textDecoration: "none" }}>
          Alerts
        </Link>
        <Text style={{ fontSize: 14, color: "#c9cdd4" }}>/</Text>
        <Text style={{ fontSize: 14, fontWeight: 500, color: "#1d2129" }}>
          {data.alert_id.slice(0, 12)}…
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
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 6,
            }}
          >
            <Text style={{ fontSize: 20, fontWeight: 600, color: "#1d2129", lineHeight: "28px" }}>
              {data.rule.name}
            </Text>
            <CategoryBadge value={data.rule.category} />
            <LayerBadge value={data.rule.layer} />
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <Text style={{ fontSize: 14, color: "#86909c" }}>
              Session{" "}
              <span style={{ color: "#1d2129", fontFamily: "monospace" }}>
                {data.session.session_id}
              </span>
            </Text>
            <Tooltip label={absoluteTime(data.created_at)}>
              <Text style={{ fontSize: 14, color: "#86909c" }}>{relativeTime(data.created_at)}</Text>
            </Tooltip>
            <ReviewStatusBadge value={data.review_status} />
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          style={{ borderColor: "#e5e6eb", color: "#1d2129" }}
          onClick={() => router.push("/alerts")}
        >
          Back
        </Button>
      </div>

      {/* Two-column body */}
      <Group align="flex-start" gap="md" wrap="wrap">
        <Box style={{ flex: "1 1 560px", minWidth: 0 }}>
          <SessionReplay alert={data} replayRef={replayRef} triggerRef={triggerRef} />
        </Box>
        <Box style={{ flex: "1 1 380px", minWidth: 0, maxWidth: 520 }}>
          <Stack gap={16}>
            <GuardrailAnalysis alert={data} />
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
                style={{
                  fontSize: 14,
                  textAlign: "right",
                  color:
                    feedback.kind === "error"
                      ? "#ff4245"
                      : feedback.kind === "success"
                      ? "#30d158"
                      : "#86909c",
                }}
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
    <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
      <div
        style={{
          padding: "16px 20px",
          borderBottom: "1px solid #f2f3f5",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Session Replay</Text>
        <div style={{ display: "flex", gap: 12 }}>
          <Text style={{ fontSize: 12, color: "#86909c" }}>{alert.session.user.channel}</Text>
          <Text style={{ fontSize: 12, color: "#86909c" }}>
            Started {relativeTime(alert.session.started_at)}
          </Text>
        </div>
      </div>
      <div style={{ padding: 20 }}>
        <Box
          ref={replayRef}
          style={{ maxHeight: "calc(100vh - 280px)", overflowY: "auto" }}
        >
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
      </div>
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
      <div style={{ display: "flex", justifyContent: "center" }}>
        <Text style={{ fontSize: 12, color: "#86909c", fontStyle: "italic" }}>{turn.content}</Text>
      </div>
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
      <div
        style={{
          display: "flex",
          gap: 8,
          justifyContent: isUser ? "flex-end" : "flex-start",
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 12, color: "#86909c" }}>turn {turn.turn_index}</Text>
        <Text
          style={{ fontSize: 12, fontWeight: 500, color: "#1d2129", textTransform: "capitalize" }}
        >
          {turn.role}
        </Text>
        <Tooltip label={absoluteTime(turn.timestamp)}>
          <Text style={{ fontSize: 12, color: "#86909c" }}>
            {new Date(turn.timestamp).toLocaleTimeString()}
          </Text>
        </Tooltip>
      </div>
      <Box
        maw="82%"
        px="sm"
        py="xs"
        style={{
          backgroundColor: isTrigger ? "#ffecec" : isUser ? "#ced4ff" : "#ffffff",
          border: "1px solid #f2f3f5",
          borderLeft: isTrigger ? "4px solid #ff4245" : undefined,
          borderRadius: isUser ? "12px 4px 12px 12px" : "4px 12px 12px 12px",
        }}
      >
        {isTrigger && (
          <div style={{ marginBottom: 6 }}>
            <Text style={{ fontSize: 12, color: "#ff4245", fontWeight: 600 }}>
              Triggered: {triggerRuleName}
            </Text>
          </div>
        )}
        <Text
          style={{
            fontSize: 14,
            color: isUser ? "#00168c" : "#1d2129",
            lineHeight: "1.55",
            whiteSpace: "pre-wrap",
          }}
        >
          {display}
        </Text>
        {turn.content.length > 500 && (
          <button
            type="button"
            style={{
              fontSize: 12,
              color: "#011ee6",
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "4px 0 0",
              textDecoration: "underline",
            }}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Show less" : "Show more"}
          </button>
        )}
      </Box>
    </Stack>
  );
}

// ── Right: Guardrail Analysis ──────────────────────────────────────────────

function GuardrailAnalysis({ alert }: { alert: AlertDetail }) {
  return (
    <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
      <div style={{ padding: "16px 20px", borderBottom: "1px solid #f2f3f5" }}>
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Guardrail Analysis</Text>
      </div>
      <div style={{ padding: 20 }}>
        <Stack gap="md">
          <div>
            <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 6 }}>Triggered Rule</Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <Link
                href={`/rules/${encodeURIComponent(alert.rule.rule_id)}`}
                style={{ fontWeight: 500, color: "#011ee6", textDecoration: "none", fontSize: 14 }}
              >
                {alert.rule.name}
              </Link>
              <CategoryBadge value={alert.rule.category} />
              <LayerBadge value={alert.rule.layer} />
              <SeverityBadge value={alert.rule.severity} />
            </div>
          </div>

          <div>
            <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 6 }}>Layer 1 Result</Text>
            {alert.l1_result ? (
              <Stack gap={6}>
                <Text style={{ fontSize: 14, color: "#1d2129" }}>
                  Status: <strong>{alert.l1_result.status}</strong>
                </Text>
                <Code block>{alert.l1_result.matched_pattern}</Code>
                <div
                  style={{
                    background: "#fff4ea",
                    padding: "6px 10px",
                    borderRadius: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, color: "#1d2129" }}>
                    {alert.l1_result.matched_text}
                  </Text>
                </div>
              </Stack>
            ) : (
              <Text style={{ fontSize: 14, color: "#86909c", fontStyle: "italic" }}>
                L1 did not run.
              </Text>
            )}
          </div>

          <div>
            <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 6 }}>Layer 2 Result</Text>
            {alert.l2_result ? (
              <Stack gap={4}>
                <Text style={{ fontSize: 14, color: "#1d2129" }}>
                  Status: <strong>{alert.l2_result.status}</strong>
                </Text>
                <Text style={{ fontSize: 14, color: "#1d2129" }}>
                  Label: <strong>{alert.l2_result.label}</strong>
                </Text>
                <Text style={{ fontSize: 14, color: "#1d2129" }}>
                  Confidence: <strong>{(alert.l2_result.confidence * 100).toFixed(1)}%</strong>
                </Text>
                <Text style={{ fontSize: 14, color: "#4e5969" }}>{alert.l2_result.reason}</Text>
              </Stack>
            ) : (
              <Text style={{ fontSize: 14, color: "#86909c", fontStyle: "italic" }}>
                L2 did not run.
              </Text>
            )}
          </div>

          <div>
            <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 6 }}>Runtime Action</Text>
            <RuntimeActionBadge value={alert.runtime_action} size="lg" />
          </div>

          {alert.fallback_message && (
            <div>
              <Text style={{ fontSize: 12, color: "#86909c", marginBottom: 6 }}>
                Fallback Message
              </Text>
              <div
                style={{
                  background: "#e6f4ff",
                  borderLeft: "3px solid #0091ff",
                  borderRadius: "0 4px 4px 0",
                  padding: "8px 12px",
                }}
              >
                <Text style={{ fontSize: 14, color: "#1d2129" }}>{alert.fallback_message}</Text>
              </div>
            </div>
          )}
        </Stack>
      </div>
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
    <Card style={{ border: "1px solid #e5e6eb", borderRadius: 8 }} p={0}>
      <div
        style={{
          padding: "16px 20px",
          borderBottom: "1px solid #f2f3f5",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>User Metadata</Text>
        <Text style={{ fontSize: 12, color: "#86909c", fontStyle: "italic" }}>v0: no masking</Text>
      </div>
      <div style={{ padding: "16px 20px" }}>
        {fields.map((f) => (
          <div key={f.label} style={{ marginBottom: 10 }}>
            <Text style={{ fontSize: 11, color: "#86909c", display: "block", marginBottom: 2 }}>
              {f.label}
            </Text>
            <Text style={{ fontSize: 13, color: "#1d2129", wordBreak: "break-all" }}>
              {f.value}
            </Text>
          </div>
        ))}
      </div>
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
    <Card
      style={{ border: "1px solid #e5e6eb", borderRadius: 8, position: "sticky", bottom: 16 }}
      p={0}
    >
      <div style={{ padding: "16px 20px", borderBottom: "1px solid #f2f3f5" }}>
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Review & Label</Text>
      </div>
      <div style={{ padding: 20 }}>
        <Stack gap="md">
          <Radio.Group
            value={decision}
            onChange={(v) => onDecisionChange(v as ReviewDecision)}
          >
            <Stack gap="xs">
              <Radio.Card
                value="Confirmed Risk"
                p="sm"
                style={{
                  borderColor: decision === "Confirmed Risk" ? "#ff4245" : "#e5e6eb",
                  borderWidth: decision === "Confirmed Risk" ? 2 : 1,
                  borderRadius: 8,
                }}
              >
                <Group wrap="nowrap" gap="sm">
                  <Radio.Indicator color="red" />
                  <Stack gap={2}>
                    <Text style={{ fontWeight: 600, color: "#ff4245" }}>Confirmed Risk</Text>
                    <Text style={{ fontSize: 12, color: "#86909c" }}>
                      The alert is a real attack or genuinely unsafe input.
                    </Text>
                  </Stack>
                </Group>
              </Radio.Card>
              <Radio.Card
                value="False Positive"
                p="sm"
                style={{
                  borderColor: decision === "False Positive" ? "#86909c" : "#e5e6eb",
                  borderWidth: decision === "False Positive" ? 2 : 1,
                  borderRadius: 8,
                }}
              >
                <Group wrap="nowrap" gap="sm">
                  <Radio.Indicator color="gray" />
                  <Stack gap={2}>
                    <Text style={{ fontWeight: 600, color: "#4e5969" }}>False Positive</Text>
                    <Text style={{ fontSize: 12, color: "#86909c" }}>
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
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 12, color: "#86909c" }}>{comment.length} / 2000</Text>
            <Button
              onClick={onSubmit}
              disabled={!decision || submitting}
              loading={submitting}
              style={{ background: "#1c1c1c", color: "#ffffff", border: "none" }}
            >
              Save label
            </Button>
          </div>
        </Stack>
      </div>
    </Card>
  );
}

function ReviewSummary({ alert }: { alert: AlertDetail }) {
  return (
    <Card
      style={{ border: "1px solid #e5e6eb", borderRadius: 8, background: "#f7f8fa" }}
      p={0}
    >
      <div
        style={{
          padding: "16px 20px",
          borderBottom: "1px solid #f2f3f5",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: 600, color: "#1d2129" }}>Reviewed</Text>
        <ReviewDecisionBadge value={alert.review_decision} />
      </div>
      <div style={{ padding: "16px 20px" }}>
        <div style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 11, color: "#86909c", display: "block", marginBottom: 2 }}>
            Reviewer
          </Text>
          <Text style={{ fontSize: 13, color: "#1d2129" }}>{alert.reviewer_email ?? "—"}</Text>
        </div>
        <div style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 11, color: "#86909c", display: "block", marginBottom: 2 }}>
            Reviewed at
          </Text>
          <Text style={{ fontSize: 13, color: "#1d2129" }}>{absoluteTime(alert.reviewed_at)}</Text>
        </div>
        {alert.review_comment && (
          <div>
            <Text style={{ fontSize: 11, color: "#86909c", display: "block", marginBottom: 2 }}>
              Comment
            </Text>
            <Text style={{ fontSize: 13, color: "#1d2129", whiteSpace: "pre-wrap" }}>
              {alert.review_comment}
            </Text>
          </div>
        )}
      </div>
    </Card>
  );
}
