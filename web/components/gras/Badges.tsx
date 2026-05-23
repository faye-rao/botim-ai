import type {
  Category,
  Layer,
  ReviewDecision,
  ReviewStatus,
  RuleStatus,
  RuntimeAction,
  Severity,
} from "../../lib/gras";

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
        width: "fit-content",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

const ACTION_STYLE: Record<RuntimeAction, { bg: string; color: string }> = {
  Allow: { bg: "#eafaee", color: "#30d158" },
  Block: { bg: "#ffecec", color: "#ff4245" },
  Route: { bg: "#fff4ea", color: "#ff9230" },
  Fallback: { bg: "#e6f4ff", color: "#0091ff" },
};

const REVIEW_STATUS_STYLE: Record<ReviewStatus, { bg: string; color: string }> = {
  Pending: { bg: "#f2f3f5", color: "#86909c" },
  Reviewed: { bg: "#eafaee", color: "#30d158" },
};

const REVIEW_DECISION_STYLE: Record<ReviewDecision, { bg: string; color: string }> = {
  "Confirmed Risk": { bg: "#ffecec", color: "#ff4245" },
  "False Positive": { bg: "#f2f3f5", color: "#86909c" },
  "Awaiting Review": { bg: "#fff4ea", color: "#ff9230" },
};

const RULE_STATUS_STYLE: Record<RuleStatus, { bg: string; color: string }> = {
  Active: { bg: "#eafaee", color: "#30d158" },
  Disabled: { bg: "#f2f3f5", color: "#86909c" },
  Shadow: { bg: "#f0f2ff", color: "#6d7cff" },
};

const LAYER_STYLE: Record<Layer, { bg: string; color: string }> = {
  L1: { bg: "#e6f4ff", color: "#0091ff" },
  L2: { bg: "#f0f2ff", color: "#6d7cff" },
};

const SEVERITY_STYLE: Record<Severity, { bg: string; color: string }> = {
  Critical: { bg: "#ffecec", color: "#ff4245" },
  High: { bg: "#fff4ea", color: "#ff9230" },
  Medium: { bg: "#fffce8", color: "#f7ba1e" },
  Low: { bg: "#f2f3f5", color: "#86909c" },
};

const CATEGORY_PALETTE: Array<{ bg: string; color: string }> = [
  { bg: "#e6f4ff", color: "#0091ff" },
  { bg: "#f0f2ff", color: "#6d7cff" },
  { bg: "#eafaee", color: "#30d158" },
  { bg: "#ffebef", color: "#ff375f" },
  { bg: "#fff4ea", color: "#ff9230" },
  { bg: "#e6fbf9", color: "#00dac3" },
  { bg: "#ced4ff", color: "#011ee6" },
  { bg: "#fbebfe", color: "#db34f2" },
];

function categoryStyle(cat: Category): { bg: string; color: string } {
  let hash = 0;
  for (let i = 0; i < cat.length; i++) hash = (hash * 31 + cat.charCodeAt(i)) >>> 0;
  return CATEGORY_PALETTE[hash % CATEGORY_PALETTE.length];
}

// size prop kept for call-site compatibility; BotimTag is fixed-size
interface BadgeProps {
  size?: "xs" | "sm" | "md" | "lg";
}

export function CategoryBadge({ value }: { value: Category } & BadgeProps) {
  const s = categoryStyle(value);
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}

export function LayerBadge({ value }: { value: Layer } & BadgeProps) {
  const s = LAYER_STYLE[value];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}

export function RuntimeActionBadge({ value }: { value: RuntimeAction } & BadgeProps) {
  const s = ACTION_STYLE[value];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}

export function ReviewStatusBadge({ value }: { value: ReviewStatus } & BadgeProps) {
  const s = REVIEW_STATUS_STYLE[value];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}

export function ReviewDecisionBadge({
  value,
}: {
  value: ReviewDecision | null;
} & BadgeProps) {
  const key = value ?? "Awaiting Review";
  const s = REVIEW_DECISION_STYLE[key];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {key}
    </BotimTag>
  );
}

export function RuleStatusBadge({ value }: { value: RuleStatus } & BadgeProps) {
  const s = RULE_STATUS_STYLE[value];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}

export function SeverityBadge({ value }: { value: Severity } & BadgeProps) {
  const s = SEVERITY_STYLE[value];
  return (
    <BotimTag bg={s.bg} color={s.color}>
      {value}
    </BotimTag>
  );
}
