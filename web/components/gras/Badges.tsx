import { Badge, MantineColor } from "@mantine/core";
import type {
  Category,
  Layer,
  ReviewDecision,
  ReviewStatus,
  RuleStatus,
  RuntimeAction,
  Severity,
} from "../../lib/gras";

// Per PRD §6 — explicit colour map.
const ACTION_COLOR: Record<RuntimeAction, MantineColor> = {
  Allow: "green",
  Block: "red",
  Route: "orange",
  Fallback: "blue",
};

const REVIEW_STATUS_COLOR: Record<ReviewStatus, MantineColor> = {
  Pending: "gray",
  Reviewed: "green",
};

const REVIEW_DECISION_COLOR: Record<ReviewDecision, MantineColor> = {
  "Confirmed Risk": "red",
  "False Positive": "gray",
};

const RULE_STATUS_COLOR: Record<RuleStatus, MantineColor> = {
  Active: "green",
  Disabled: "gray",
  Shadow: "violet",
};

const LAYER_COLOR: Record<Layer, MantineColor> = {
  L1: "blue",
  L2: "indigo",
  "L1+L2": "grape",
};

const SEVERITY_COLOR: Record<Severity, MantineColor> = {
  Critical: "red",
  High: "orange",
  Medium: "yellow",
  Low: "gray",
};

// Categories share a deterministic colour from a small palette so the same
// category looks the same everywhere it appears.
const CATEGORY_PALETTE: MantineColor[] = ["blue", "violet", "teal", "pink", "orange", "cyan", "indigo", "grape"];
function categoryColor(cat: Category): MantineColor {
  let hash = 0;
  for (let i = 0; i < cat.length; i++) hash = (hash * 31 + cat.charCodeAt(i)) >>> 0;
  return CATEGORY_PALETTE[hash % CATEGORY_PALETTE.length];
}

interface BadgeProps {
  size?: "xs" | "sm" | "md" | "lg";
}

export function CategoryBadge({ value, size = "sm" }: { value: Category } & BadgeProps) {
  return (
    <Badge size={size} variant="light" color={categoryColor(value)}>
      {value}
    </Badge>
  );
}

export function LayerBadge({ value, size = "sm" }: { value: Layer } & BadgeProps) {
  return (
    <Badge size={size} variant="outline" color={LAYER_COLOR[value]}>
      {value}
    </Badge>
  );
}

export function RuntimeActionBadge({ value, size = "sm" }: { value: RuntimeAction } & BadgeProps) {
  return (
    <Badge size={size} variant="filled" color={ACTION_COLOR[value]}>
      {value}
    </Badge>
  );
}

export function ReviewStatusBadge({ value, size = "sm" }: { value: ReviewStatus } & BadgeProps) {
  return (
    <Badge size={size} variant="light" color={REVIEW_STATUS_COLOR[value]}>
      {value}
    </Badge>
  );
}

export function ReviewDecisionBadge({
  value,
  size = "sm",
}: {
  value: ReviewDecision | null;
} & BadgeProps) {
  if (!value) {
    return (
      <Badge size={size} variant="default" color="gray">
        —
      </Badge>
    );
  }
  return (
    <Badge size={size} variant="light" color={REVIEW_DECISION_COLOR[value]}>
      {value}
    </Badge>
  );
}

export function RuleStatusBadge({ value, size = "sm" }: { value: RuleStatus } & BadgeProps) {
  return (
    <Badge size={size} variant="light" color={RULE_STATUS_COLOR[value]}>
      {value}
    </Badge>
  );
}

export function SeverityBadge({ value, size = "sm" }: { value: Severity } & BadgeProps) {
  return (
    <Badge size={size} variant="light" color={SEVERITY_COLOR[value]}>
      {value}
    </Badge>
  );
}
