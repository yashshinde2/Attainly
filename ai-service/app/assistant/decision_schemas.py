"""Typed Pydantic schemas for Sprint 9.6.3 structured decisions & UI contracts."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

DecisionAction = Literal[
    "answer",
    "call_tool",
    "ask_clarification",
    "request_confirmation",
    "unsupported_request",
    "permission_denied",
]

# Strict allowlist of trusted application routes (never model-generated arbitrary URLs)
ALLOWLISTED_ROUTES = frozenset(
    {
        "/student",
        "/student/achievements",
        "/student/certifications",
        "/student/documents",
        "/student/resume",
        "/faculty",
        "/faculty/research",
        "/faculty/development",
        "/faculty/cv",
        "/admin",
        "/admin/verifications",
        "/admin/events",
        "/admin/reports",
        "/admin/inspections",
        "/admin/students",
        "/admin/faculty",
    }
)


class PrincipalContext(BaseModel):
    """Trusted authenticated principal passed by server-side proxy ONLY.
    Model output can NEVER override any field on this object.
    """

    model_config = ConfigDict(extra="forbid")

    user_id: str = Field(min_length=1, max_length=128)
    institution_id: str = Field(min_length=1, max_length=128)
    role_key: Literal["STUDENT", "FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"]
    department: str | None = Field(default=None, max_length=128)
    authorized_departments: list[str] | None = None
    first_name: str | None = Field(default=None, max_length=80)
    permissions: list[str] = Field(default_factory=list)


class StructuredDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: DecisionAction
    tool: str | None = None
    arguments: dict[str, Any] = Field(default_factory=dict)
    message: str = ""
    clarification_question: str | None = None
    clarification_options: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)


# ---- Structured UI Response Components (14 reusable contracts) ----


class TextComponent(BaseModel):
    type: Literal["text"] = "text"
    content: str


class KpiItem(BaseModel):
    label: str
    value: str | int | float
    hint: str | None = None


class KpiSummaryComponent(BaseModel):
    type: Literal["kpi_summary"] = "kpi_summary"
    title: str
    items: list[KpiItem]


class DataTableComponent(BaseModel):
    type: Literal["data_table"] = "data_table"
    title: str
    columns: list[str]
    rows: list[dict[str, Any]]
    synthetic: bool = True


class ChartSeriesPoint(BaseModel):
    label: str
    value: float


class BarChartComponent(BaseModel):
    type: Literal["bar_chart"] = "bar_chart"
    title: str
    data: list[ChartSeriesPoint]


class LineChartComponent(BaseModel):
    type: Literal["line_chart"] = "line_chart"
    title: str
    data: list[ChartSeriesPoint]


class PieChartComponent(BaseModel):
    type: Literal["pie_chart"] = "pie_chart"
    title: str
    data: list[ChartSeriesPoint]


class ReportPreviewComponent(BaseModel):
    type: Literal["report_preview"] = "report_preview"
    title: str
    academic_year: str | None = None
    department: str | None = None
    format: Literal["pdf", "xlsx", "csv", "zip"] = "xlsx"
    row_count: int = 0
    summary: str
    synthetic: bool = True


class DownloadRefComponent(BaseModel):
    type: Literal["download_ref"] = "download_ref"
    ref_id: str
    filename: str
    format: Literal["pdf", "xlsx", "csv", "zip"]
    synthetic: bool = True


class EvidenceItem(BaseModel):
    id: str
    title: str
    status: str


class EvidenceListComponent(BaseModel):
    type: Literal["evidence_list"] = "evidence_list"
    title: str
    items: list[EvidenceItem]
    synthetic: bool = True


class ClarificationOptionsComponent(BaseModel):
    type: Literal["clarification_options"] = "clarification_options"
    question: str
    options: list[str]


class ApprovalCardComponent(BaseModel):
    type: Literal["approval_card"] = "approval_card"
    action_id: str
    tool: str
    title: str
    summary: str
    arguments: dict[str, Any]
    status: Literal[
        "PROPOSED",
        "AWAITING_CONFIRMATION",
        "CONFIRMED",
        "REJECTED",
        "EXPIRED",
        "EXECUTED",
        "FAILED",
    ]
    expires_at: str
    synthetic: bool = True


class NavigationActionComponent(BaseModel):
    type: Literal["navigation_action"] = "navigation_action"
    label: str
    route: str


class EmptyStateComponent(BaseModel):
    type: Literal["empty_state"] = "empty_state"
    title: str
    description: str


class ErrorComponent(BaseModel):
    type: Literal["error"] = "error"
    code: str
    message: str


UIComponent = (
    TextComponent
    | KpiSummaryComponent
    | DataTableComponent
    | BarChartComponent
    | LineChartComponent
    | PieChartComponent
    | ReportPreviewComponent
    | DownloadRefComponent
    | EvidenceListComponent
    | ClarificationOptionsComponent
    | ApprovalCardComponent
    | NavigationActionComponent
    | EmptyStateComponent
    | ErrorComponent
)


class OrchestrateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    principal: PrincipalContext
    conversation_id: str = Field(default="default", min_length=1, max_length=128)
    message: str = Field(min_length=1, max_length=4000)
    reset_conversation: bool = False
    clear_filters: bool = False


class ApprovalActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    principal: PrincipalContext
    conversation_id: str = Field(min_length=1, max_length=128)
    action_id: str = Field(min_length=1, max_length=128)
    decision: Literal["confirm", "reject"]
    arguments_digest: str | None = None


class OrchestrateResponse(BaseModel):
    run_id: str
    conversation_id: str
    action: DecisionAction
    message: str
    tool: str | None = None
    arguments: dict[str, Any] = Field(default_factory=dict)
    components: list[dict[str, Any]] = Field(default_factory=list)
    state_snapshot: dict[str, Any] = Field(default_factory=dict)
    synthetic: bool = True
    timings_ms: dict[str, int] = Field(default_factory=dict)
