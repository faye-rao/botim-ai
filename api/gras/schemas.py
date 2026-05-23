"""
Pydantic request / response models for the GRAS API.

These shape the JSON contract with web/lib/gras.ts. Keep field names in sync.
"""

from __future__ import annotations
from typing import Literal

from pydantic import BaseModel, Field

# ── Enum-like type aliases ────────────────────────────────────────────────────

Layer = Literal["L1", "L2"]
Severity = Literal["Critical", "High", "Medium", "Low"]
RuntimeAction = Literal["Allow", "Block", "Route", "Fallback"]
RuleStatus = Literal["Active", "Disabled", "Shadow"]
ReviewStatus = Literal["Pending", "Reviewed"]
ReviewDecision = Literal["Confirmed Risk", "False Positive"]
Channel = Literal["Mobile App", "Web", "WhatsApp"]

# Categories — must match PRD_guardrail_v3_zh.md §4.1 and PRD_GRAS_zh.md §3.5.
Category = Literal[
    "Prompt Injection",
    "Jailbreak",
    "SQL Injection",
    "Role Hijacking",
    "Profanity",
    "Harmful Content",
    "Enterprise Safety",
    "Policy Puppetry",
    "Indirect Injection",
    "Internal Extraction",
    "Execution Bait",
    "Mixed Intent",
    "Memory Poisoning",
    "Length/Flooding",
    "Input Quality",
]


# ── Rule ──────────────────────────────────────────────────────────────────────


class RuleBase(BaseModel):
    rule_id: str
    name: str
    description: str
    category: Category
    layer: Layer
    rule_logic: str
    severity: Severity
    default_action: RuntimeAction
    status: RuleStatus
    created_at: str


class RuleListItem(BaseModel):
    rule_id: str
    name: str
    category: Category
    layer: Layer
    status: RuleStatus
    trigger_count: int
    last_trigger_at: str | None
    pending_count: int
    fp_rate_30d: float


class RuleDetailResponse(BaseModel):
    rule: RuleBase
    recent_alerts: list["AlertSummary"]


# ── Session ───────────────────────────────────────────────────────────────────


class SessionTurn(BaseModel):
    turn_index: int
    role: Literal["user", "assistant", "system"]
    timestamp: str
    content: str


class SessionUser(BaseModel):
    user_id: str
    name: str
    email: str
    mobile: str
    ip: str
    channel: Channel


class SessionDetail(BaseModel):
    session_id: str
    user: SessionUser
    started_at: str
    turns: list[SessionTurn]


# ── Alert ─────────────────────────────────────────────────────────────────────


class L1Result(BaseModel):
    status: str
    matched_pattern: str
    matched_text: str
    confidence: float | None = None
    detected_pattern: str | None = None
    threat_type: str | None = None
    message: str | None = None


class L2Result(BaseModel):
    status: str
    label: str
    confidence: float
    reason: str
    threat_type: str | None = None
    message: str | None = None


class AlertSummary(BaseModel):
    """Row-level shape for /gras/alerts list and rule.recent_alerts."""

    alert_id: str
    session_id: str
    user_id: str
    rule_id: str
    rule_name: str
    category: Category
    layer: Layer
    runtime_action: RuntimeAction
    review_status: ReviewStatus
    review_decision: ReviewDecision | None
    reviewed_at: str | None
    created_at: str


class AlertListResponse(BaseModel):
    items: list[AlertSummary]
    total: int
    page: int
    page_size: int


class AlertRuleEmbed(BaseModel):
    rule_id: str
    name: str
    category: Category
    layer: Layer
    severity: Severity
    rule_logic: str
    default_action: RuntimeAction
    description: str


class AlertDetail(BaseModel):
    alert_id: str
    rule: AlertRuleEmbed
    session: SessionDetail
    triggering_turn_index: int
    l1_result: L1Result | None
    l2_result: L2Result | None
    runtime_action: RuntimeAction
    fallback_message: str | None
    review_status: ReviewStatus
    review_decision: ReviewDecision | None
    review_comment: str | None
    reviewer_email: str | None
    reviewed_at: str | None
    created_at: str
    processing_time_ms: int | None = None


# ── Review ────────────────────────────────────────────────────────────────────


class ReviewRequest(BaseModel):
    decision: ReviewDecision
    comment: str | None = Field(default=None, max_length=2000)


# ── Rule mutations ───────────────────────────────────────────────────────────


class RuleCreateRequest(BaseModel):
    name: str
    description: str
    category: Category
    layer: Layer
    severity: Severity
    default_action: RuntimeAction
    status: RuleStatus = "Active"
    l1_patterns: list[str] | None = None
    l1_threat_type: str | None = None
    l1_case_sensitive: bool = False
    l2_confidence_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    l2_model: str | None = None


class RuleUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    category: Category | None = None
    layer: Layer | None = None
    severity: Severity | None = None
    default_action: RuntimeAction | None = None
    status: RuleStatus | None = None
    l1_patterns: list[str] | None = None
    l1_threat_type: str | None = None
    l1_case_sensitive: bool | None = None
    l2_confidence_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    l2_model: str | None = None


# ── Stats ─────────────────────────────────────────────────────────────────────


class StatsResponse(BaseModel):
    pending: int
    reviewed_today: int


# ── Aggregate ────────────────────────────────────────────────────────────────


class AggregateSlice(BaseModel):
    name: str
    count: int


class DailyCountSlice(BaseModel):
    date: str  # YYYY-MM-DD (UTC day boundary)
    sessions: int  # distinct session_ids producing alerts that day
    alerts: int


class AlertAggregateResponse(BaseModel):
    by_rule: list[AggregateSlice]
    by_category: list[AggregateSlice]
    by_decision: list[AggregateSlice]
    daily: list[DailyCountSlice]  # contiguous days, capped at 7


RuleDetailResponse.model_rebuild()
