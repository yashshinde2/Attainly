"""Typed, MCP-compatible role-aware tool registry (Phase 1 & 5).

Every tool maps to a real Attainly service boundary. In Sprint 9.6.3, all tools
execute deterministic SYNTHETIC mock implementations (zero production DB access,
zero SQL execution, zero shell/filesystem access). Authorization is ALWAYS enforced
independently by `authorize_tool()` before execution.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from .decision_schemas import PrincipalContext

ToolScope = Literal["own", "department", "institution"]
ToolAccess = Literal["read", "write"]


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    input_schema: dict[str, Any]
    allowed_roles: frozenset[str]
    scope: ToolScope
    access: ToolAccess
    requires_confirmation: bool
    mapped_service: str
    output_type: str
    timeout_ms: int = 10_000
    max_result_bytes: int = 64_000
    allowed_args: frozenset[str] = field(default_factory=frozenset)


def _obj_schema(props: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": props,
        "required": required or [],
        "additionalProperties": False,
    }


TOOLS: dict[str, ToolDefinition] = {
    "get_my_profile": ToolDefinition(
        name="get_my_profile",
        description="Get the authenticated user's own profile (profile, माझे प्रोफाइल, मेरा प्रोफाइल).",
        input_schema=_obj_schema({}),
        allowed_roles=frozenset({"STUDENT", "FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="own",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/student.ts | faculty.ts",
        output_type="kpi_summary",
        allowed_args=frozenset(),
    ),
    "get_my_achievements": ToolDefinition(
        name="get_my_achievements",
        description="List the authenticated student's own achievements (माझी कामगिरी, मेरी उपलब्धियां).",
        input_schema=_obj_schema(
            {"academicYear": {"type": "string"}, "category": {"type": "string"}, "status": {"type": "string"}}
        ),
        allowed_roles=frozenset({"STUDENT"}),
        scope="own",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/student-achievements.ts",
        output_type="data_table",
        allowed_args=frozenset({"academicYear", "category", "status"}),
    ),
    "get_my_certifications": ToolDefinition(
        name="get_my_certifications",
        description="List the authenticated user's own certifications (प्रमाणपत्रे, सर्टिफिकेशन).",
        input_schema=_obj_schema({"status": {"type": "string"}, "search": {"type": "string"}}),
        allowed_roles=frozenset({"STUDENT", "FACULTY"}),
        scope="own",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/student-overview.ts | faculty-portfolio.ts",
        output_type="data_table",
        allowed_args=frozenset({"status", "search"}),
    ),
    "get_my_pending_submissions": ToolDefinition(
        name="get_my_pending_submissions",
        description="List the authenticated user's own pending verification submissions.",
        input_schema=_obj_schema({}),
        allowed_roles=frozenset({"STUDENT", "FACULTY"}),
        scope="own",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/verification.ts",
        output_type="evidence_list",
        allowed_args=frozenset(),
    ),
    "get_faculty_publications": ToolDefinition(
        name="get_faculty_publications",
        description="List faculty research publications (संशोधन प्रकाशने, फैकल्टी पब्लिकेशन, papers).",
        input_schema=_obj_schema({"department": {"type": "string"}, "academicYear": {"type": "string"}}),
        allowed_roles=frozenset({"FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/faculty-portfolio.ts",
        output_type="data_table",
        allowed_args=frozenset({"department", "academicYear"}),
    ),
    "get_pending_verifications": ToolDefinition(
        name="get_pending_verifications",
        description="Show pending verification queue items (प्रलंबित पडताळणी, पेंडिंग वेरिफिकेशन).",
        input_schema=_obj_schema({"department": {"type": "string"}, "olderThanDays": {"type": "integer"}}),
        allowed_roles=frozenset({"FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/verification.ts",
        output_type="data_table",
        allowed_args=frozenset({"department", "olderThanDays"}),
    ),
    "get_department_statistics": ToolDefinition(
        name="get_department_statistics",
        description="Get department-level KPIs and counts (विभाग आकडेवारी, विभाग सांख्यिकी).",
        input_schema=_obj_schema({"department": {"type": "string"}, "academicYear": {"type": "string"}}),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/department.ts | analytics",
        output_type="kpi_summary",
        allowed_args=frozenset({"department", "academicYear"}),
    ),
    "get_event_participation": ToolDefinition(
        name="get_event_participation",
        description="Compare event participation counts by category (कार्यक्रम सहभाग, इवेंट प्रतिभागी).",
        input_schema=_obj_schema({"category": {"type": "string"}, "academicYear": {"type": "string"}, "department": {"type": "string"}}),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/event.ts",
        output_type="bar_chart",
        allowed_args=frozenset({"category", "academicYear", "department"}),
    ),
    "get_achievement_statistics": ToolDefinition(
        name="get_achievement_statistics",
        description="Aggregate student achievement counts, hackathon participants, and winners.",
        input_schema=_obj_schema(
            {
                "academicYear": {"type": "string"},
                "department": {"type": "string"},
                "subcategory": {"type": "string"},
                "includeWinners": {"type": "boolean"},
            }
        ),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/reports.ts",
        output_type="data_table",
        allowed_args=frozenset({"academicYear", "department", "subcategory", "includeWinners"}),
    ),
    "generate_achievement_report": ToolDefinition(
        name="generate_achievement_report",
        description="Generate achievement/hackathon/sports report in xlsx, pdf, or csv (अहवाल, रिपोर्ट, report banav).",
        input_schema=_obj_schema(
            {
                "academicYear": {"type": "string"},
                "department": {"type": "string"},
                "subcategory": {"type": "string"},
                "includeWinners": {"type": "boolean"},
                "format": {"type": "string", "enum": ["xlsx", "pdf", "csv"]},
            }
        ),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/report-studio.ts",
        output_type="report_preview",
        allowed_args=frozenset({"academicYear", "department", "subcategory", "includeWinners", "format"}),
    ),
    "generate_faculty_report": ToolDefinition(
        name="generate_faculty_report",
        description="Generate faculty publication/FDP report in pdf or xlsx.",
        input_schema=_obj_schema(
            {"department": {"type": "string"}, "academicYear": {"type": "string"}, "format": {"type": "string", "enum": ["pdf", "xlsx"]}}
        ),
        allowed_roles=frozenset({"FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/faculty-portfolio.ts | reports.ts",
        output_type="report_preview",
        allowed_args=frozenset({"department", "academicYear", "format"}),
    ),
    "generate_certification_report": ToolDefinition(
        name="generate_certification_report",
        description="Generate verified student/faculty certification report.",
        input_schema=_obj_schema(
            {"department": {"type": "string"}, "academicYear": {"type": "string"}, "format": {"type": "string", "enum": ["pdf", "xlsx", "csv"]}}
        ),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/reports.ts",
        output_type="report_preview",
        allowed_args=frozenset({"department", "academicYear", "format"}),
    ),
    "prepare_evidence_export": ToolDefinition(
        name="prepare_evidence_export",
        description="Prepare an accreditation/audit ZIP evidence export bundle.",
        input_schema=_obj_schema({"department": {"type": "string"}, "academicYear": {"type": "string"}}),
        allowed_roles=frozenset({"INSTITUTION_ADMIN"}),
        scope="institution",
        access="read",
        requires_confirmation=False,
        mapped_service="lib/server/services/inspection.ts | dossier-export.ts",
        output_type="download_ref",
        allowed_args=frozenset({"department", "academicYear"}),
    ),
    "prepare_data_collection_request": ToolDefinition(
        name="prepare_data_collection_request",
        description="Prepare a data collection campaign (REQUIRES human confirmation before sending).",
        input_schema=_obj_schema(
            {"title": {"type": "string"}, "department": {"type": "string"}, "dueDate": {"type": "string"}},
            required=["title"],
        ),
        allowed_roles=frozenset({"COORDINATOR", "INSTITUTION_ADMIN"}),
        scope="department",
        access="write",
        requires_confirmation=True,
        mapped_service="lib/server/services/data-requests.ts",
        output_type="approval_card",
        allowed_args=frozenset({"title", "department", "dueDate"}),
    ),
    "prepare_event_creation": ToolDefinition(
        name="prepare_event_creation",
        description="Prepare creation of an institutional event (REQUIRES human confirmation).",
        input_schema=_obj_schema(
            {"title": {"type": "string"}, "category": {"type": "string"}, "date": {"type": "string"}},
            required=["title"],
        ),
        allowed_roles=frozenset({"INSTITUTION_ADMIN"}),
        scope="institution",
        access="write",
        requires_confirmation=True,
        mapped_service="lib/server/services/event.ts",
        output_type="approval_card",
        allowed_args=frozenset({"title", "category", "date"}),
    ),
}


def list_authorized_tools(principal: PrincipalContext) -> list[ToolDefinition]:
    return [t for t in TOOLS.values() if principal.role_key in t.allowed_roles]


def validate_arguments(tool: ToolDefinition, args: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    if not isinstance(args, dict):
        return {}, "Arguments must be a JSON object."
    unknown = set(args.keys()) - tool.allowed_args
    if unknown:
        return {}, f"Unsupported argument(s): {', '.join(sorted(unknown))}"
    cleaned: dict[str, Any] = {}
    props = tool.input_schema.get("properties") or {}
    for req in tool.input_schema.get("required") or []:
        if req not in args or not str(args.get(req) or "").strip():
            return {}, f"Missing required argument: {req}"
    for k, v in args.items():
        if v is None:
            continue
        spec = props.get(k) or {}
        enum = spec.get("enum")
        if enum and v not in enum:
            return {}, f"Invalid value for '{k}'. Allowed: {', '.join(enum)}"
        if spec.get("type") == "integer" and not isinstance(v, int):
            try:
                v = int(v)
            except (TypeError, ValueError):
                return {}, f"Argument '{k}' must be an integer."
        if spec.get("type") == "boolean" and not isinstance(v, bool):
            return {}, f"Argument '{k}' must be a boolean."
        cleaned[k] = v
    return cleaned, None


def authorize_tool(
    principal: PrincipalContext, tool_name: str, args: dict[str, Any]
) -> tuple[bool, str | None]:
    tool = TOOLS.get(tool_name)
    if tool is None:
        return False, f"Unknown tool '{tool_name}'."
    if principal.role_key not in tool.allowed_roles:
        return False, f"Role {principal.role_key} is not authorized to use '{tool_name}'."
    # Cross-department isolation for COORDINATOR (fail closed if scope missing!)
    if principal.role_key == "COORDINATOR" and tool.scope == "department":
        allowed_depts = [d.lower() for d in (principal.authorized_departments or []) if d]
        if principal.department:
            allowed_depts.append(principal.department.lower())
        if not allowed_depts:
            return False, "Coordinator account has no assigned department scope."
        requested_dept = str(args.get("department") or "").strip()
        if requested_dept and requested_dept.lower() not in allowed_depts:
            label = principal.department or ", ".join(principal.authorized_departments or [])
            return (
                False,
                f"Coordinator access is restricted to department '{label}'. Requested '{requested_dept}'.",
            )
    # Cross-student isolation (reject explicit target userId/studentId on own-scope tools)
    if tool.scope == "own" and ("studentId" in args or "userId" in args):
        return False, "You can only access your own records."
    return True, None


def execute_synthetic_tool(
    tool_name: str, principal: PrincipalContext, args: dict[str, Any]
) -> tuple[str, list[dict[str, Any]]]:
    """Deterministic SYNTHETIC execution (clearly labelled `synthetic: true`)."""
    dept = str(args.get("department") or principal.department or "All Departments")
    year = str(args.get("academicYear") or "2025-26")
    fmt = str(args.get("format") or "xlsx")
    subcat = str(args.get("subcategory") or "Hackathon")
    winners_only = bool(args.get("includeWinners"))

    if tool_name == "get_my_profile":
        return (
            f"Showing your synthetic {principal.role_key.lower()} profile.",
            [
                {
                    "type": "kpi_summary",
                    "title": "My Profile (Synthetic)",
                    "items": [
                        {"label": "Role", "value": principal.role_key},
                        {"label": "Department", "value": principal.department or "Institution"},
                        {"label": "Status", "value": "Active"},
                    ],
                }
            ],
        )

    if tool_name == "get_my_achievements":
        rows = [
            {"title": "National Innovation Hackathon", "category": "Hackathon", "status": "VERIFIED", "year": year},
            {"title": "Inter-College Coding Contest", "category": "Technical", "status": "PENDING", "year": year},
        ]
        return (
            f"Found {len(rows)} synthetic achievement record(s).",
            [
                {"type": "data_table", "title": "My Achievements (Synthetic)", "columns": ["title", "category", "status", "year"], "rows": rows, "synthetic": True},
                {"type": "navigation_action", "label": "Open My Achievements", "route": "/student/achievements"},
            ],
        )

    if tool_name == "get_my_certifications":
        rows = [
            {"name": "Python (Basic)", "issuer": "HackerRank", "status": "VERIFIED"},
            {"name": "Cloud Practitioner", "issuer": "AWS", "status": "VERIFIED"},
        ]
        return (
            f"Found {len(rows)} synthetic certification(s).",
            [
                {"type": "data_table", "title": "My Certifications (Synthetic)", "columns": ["name", "issuer", "status"], "rows": rows, "synthetic": True},
                {"type": "navigation_action", "label": "Open Certifications", "route": "/student/certifications"},
            ],
        )

    if tool_name == "get_my_pending_submissions":
        return (
            "You have 1 synthetic submission awaiting verification.",
            [
                {
                    "type": "evidence_list",
                    "title": "Pending Submissions (Synthetic)",
                    "items": [{"id": "sub_syn_01", "title": "Workshop Participation Certificate", "status": "PENDING"}],
                    "synthetic": True,
                }
            ],
        )

    if tool_name == "get_pending_verifications":
        days = args.get("olderThanDays")
        rows = [
            {"id": "ver_01", "department": dept, "type": "Achievement", "ageDays": 9, "status": "PENDING"},
            {"id": "ver_02", "department": dept, "type": "Certification", "ageDays": 4, "status": "PENDING"},
        ]
        if isinstance(days, int):
            rows = [r for r in rows if r["ageDays"] >= days]
        return (
            f"Found {len(rows)} synthetic pending verification(s) for {dept}.",
            [
                {"type": "data_table", "title": f"Pending Verifications — {dept} (Synthetic)", "columns": ["id", "department", "type", "ageDays", "status"], "rows": rows, "synthetic": True},
                {"type": "navigation_action", "label": "Open Verifications", "route": "/admin/verifications"},
            ],
        )

    if tool_name == "get_faculty_publications":
        rows = [
            {"title": "Edge Inference Optimization", "venue": "IEEE", "department": dept, "year": year},
            {"title": "Scalable Cloud Security", "venue": "Springer", "department": dept, "year": year},
        ]
        return (
            f"Found {len(rows)} synthetic publication(s) for {dept} ({year}).",
            [{"type": "data_table", "title": f"Faculty Publications — {dept} (Synthetic)", "columns": ["title", "venue", "department", "year"], "rows": rows, "synthetic": True}],
        )

    if tool_name == "get_department_statistics":
        return (
            f"Synthetic statistics for {dept} ({year}).",
            [
                {
                    "type": "kpi_summary",
                    "title": f"{dept} Overview ({year}, Synthetic)",
                    "items": [
                        {"label": "Verified Achievements", "value": 48},
                        {"label": "Certifications", "value": 112},
                        {"label": "Faculty Publications", "value": 14},
                        {"label": "Pending Verifications", "value": 6},
                    ],
                }
            ],
        )

    if tool_name == "get_event_participation":
        return (
            f"Synthetic event participation comparison for {year}.",
            [
                {
                    "type": "bar_chart",
                    "title": f"Event Participation ({year}, Synthetic)",
                    "data": [
                        {"label": "Technical", "value": 140},
                        {"label": "Cultural", "value": 95},
                        {"label": "Sports", "value": 68},
                        {"label": "Workshops", "value": 122},
                    ],
                }
            ],
        )

    if tool_name == "get_achievement_statistics":
        rows = [
            {"department": dept, "subcategory": subcat, "title": "Smart India Hackathon", "result": "WINNER", "year": year},
            {"department": dept, "subcategory": subcat, "title": "Regional Code Sprint", "result": "PARTICIPATION", "year": year},
        ]
        if winners_only:
            rows = [r for r in rows if r["result"] == "WINNER"]
        return (
            f"Found {len(rows)} synthetic {subcat} record(s) for {dept} ({year})"
            + (" [winners only]." if winners_only else "."),
            [
                {
                    "type": "data_table",
                    "title": f"{subcat} — {dept} ({year}, Synthetic)",
                    "columns": ["department", "subcategory", "title", "result", "year"],
                    "rows": rows,
                    "synthetic": True,
                }
            ],
        )

    if tool_name in ("generate_achievement_report", "generate_faculty_report", "generate_certification_report"):
        row_count = 12 if winners_only else 42
        return (
            f"Prepared synthetic {fmt.upper()} report for {dept} ({year}).",
            [
                {
                    "type": "report_preview",
                    "title": f"{tool_name.replace('generate_', '').replace('_', ' ').title()} ({year})",
                    "academic_year": year,
                    "department": dept,
                    "format": fmt,
                    "row_count": row_count,
                    "summary": f"Synthetic preview with {row_count} verified record(s)"
                    + (" (winners only)" if winners_only else "")
                    + ".",
                    "synthetic": True,
                },
                {
                    "type": "download_ref",
                    "ref_id": f"syn_{tool_name}_{year}",
                    "filename": f"synthetic_{tool_name}_{year}.{fmt}",
                    "format": fmt,
                    "synthetic": True,
                },
            ],
        )

    if tool_name == "prepare_evidence_export":
        return (
            f"Prepared synthetic evidence ZIP export for {dept} ({year}).",
            [
                {
                    "type": "download_ref",
                    "ref_id": f"syn_evidence_{year}",
                    "filename": f"synthetic_evidence_{year}.zip",
                    "format": "zip",
                    "synthetic": True,
                }
            ],
        )

    return ("Synthetic tool executed.", [{"type": "empty_state", "title": "Synthetic result", "description": "No records."}])
