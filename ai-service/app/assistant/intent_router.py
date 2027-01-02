"""Compositional zero-inference intent router for routine read-only Attainly requests.

Maps unambiguous, supported read-only requests across English, Marathi, Hindi,
and Roman Marathi directly to validated tool proposals WITHOUT starting or calling
Qwen / llama-server.

Security contract:
- Emits ONLY tool name + validated argument candidates.
- NEVER bypasses RBAC, department scoping, or tenant isolation.
  Every routed call still flows through validate_arguments() -> authorize_tool()
  -> Next.js server-side authorization and Prisma query scoping.
- Never routes complex, multi-clause, ambiguous, or write requests.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .decision_schemas import PrincipalContext

# Signals that a request is complex/semantic/write and should use Qwen (not direct routing)
_COMPLEX_OR_WRITE_RE = re.compile(
    r"\b(?:why|explain|summarize\s+the\s+trend|compare|vs\.?|versus|predict|recommend|"
    r"draft|write|send|create|schedule|notify|email|delete|update|modify|approve|reject|"
    r"export|report|excel|xlsx|pdf|csv|zip|dossier|because|although|however|except|unless|"
    r"trend|growth|between\s+\d+\s+and\s+\d+|last\s+\d+\s+months|top\s+\d+)\b|"
    r"(?:अहवाल|रिपोर्ट|निर्यात|तुलना|का\s+नाही|बना|बनाव|तयार\s+करा|पाठवा)",
    re.I,
)

# Clear action intent verbs across English, Marathi, Hindi, Roman Marathi
_ACTION_RE = re.compile(
    r"\b(?:show|list|display|find|retrieve|get|fetch|view|check|give\s+me|what(?:'s|\s+are|\s+is)|"
    r"how\s+many|count|open|see|my|"
    r"dakhav|dakhva|dakhava|dikhao|dikhaiye|batao|sanga|kiti|kitne|kaunse|kya\s+hai)\b|"
    r"(?:दाखवा|दाखव|दिखाओ|दिखाइए|सांगा|बताओ|किती|आहेत|माझी|माझे|माझा|मेरी|मेरे|मेरा|पाहिजे)",
    re.I,
)

_OWN_RE = re.compile(
    r"\b(?:my|mine|me|i\s+have|mazi|mazhi|maze|mazhe|majhe|maza|meri|mere|mera)\b|"
    r"(?:माझी|माझे|माझा|मेरी|मेरे|मेरा)",
    re.I,
)

_DEPT_MAP: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:computer\s+science|computer|cse|cs)\b", re.I), "Computer Science"),
    (re.compile(r"\b(?:information\s+technology|\bit\b)\b", re.I), "IT"),
    (re.compile(r"\b(?:entc|electronics)\b", re.I), "ENTC"),
    (re.compile(r"\b(?:mechanical|mech)\b", re.I), "Mechanical"),
    (re.compile(r"\b(?:civil)\b", re.I), "Civil"),
    (re.compile(r"\b(?:ai\s*&\s*ds|aids)\b", re.I), "AI&DS"),
]

_YEAR_RE = re.compile(r"\b(20\d{2}-\d{2})\b")

# Resource patterns
_PROFILE_RE = re.compile(r"\b(?:profile|account\s+summary|my\s+summary)\b|(?:प्रोफाइल)", re.I)
_PENDING_SUB_RE = re.compile(
    r"\b(?:pending\s+submissions?|my\s+pending(?:\s+records?|\s+items?|\s+status)?|"
    r"my\s+submissions?|submitted\s+pending)\b|(?:प्रलंबित\s+(?:अर्ज|नोंदी|सबमिशन))",
    re.I,
)
_PENDING_VER_RE = re.compile(
    r"\b(?:pending\s+verifications?|verification\s+queue|verifications?\s+pending|"
    r"items?\s+to\s+verify|pending\s+reviews?|to\s+verify)\b|"
    r"(?:प्रलंबित\s+पडताळणी|पेंडिंग\s+वेरिफिकेशन|पडताळणी\s+बाकी)",
    re.I,
)
_DEPT_STATS_RE = re.compile(
    r"\b(?:department(?:al)?\s+(?:statistics|stats|overview|summary|kpi(?:s)?|metrics)|"
    r"dept\s+(?:stats|statistics|overview)|institution(?:al)?\s+(?:statistics|stats|overview|summary))\b|"
    r"(?:विभाग(?:ाची)?\s+(?:आकडेवारी|सांख्यिकी)|संस्थेची\s+आकडेवारी)",
    re.I,
)
_ACH_STATS_RE = re.compile(
    r"\b(?:achievement(?:s)?\s+(?:statistics|stats|summary|list|records?)|"
    r"hackathon(?:s)?\s+(?:statistics|stats|records?|winners?)|"
    r"winners?\s+list)\b",
    re.I,
)
_EVENT_PART_RE = re.compile(
    r"\b(?:event(?:s)?\s+participation|event(?:s)?\s+stats|event(?:s)?\s+statistics)\b|"
    r"(?:कार्यक्रम\s+सहभाग|इवेंट\s+प्रतिभागी)",
    re.I,
)
_PUBLICATIONS_RE = re.compile(
    r"\b(?:publications?|research\s+papers?|journal\s+papers?|papers?)\b|"
    r"(?:प्रकाशने|संशोधन\s+प्रकाशने|पब्लिकेशन)",
    re.I,
)
_CERTIFICATIONS_RE = re.compile(
    r"\b(?:certifications?|certificates?|certs?)\b|(?:प्रमाणपत्रे|प्रमाणपत्र|सर्टिफिकेट|सर्टिफिकेशन)",
    re.I,
)
_ACHIEVEMENTS_RE = re.compile(
    r"\b(?:achievements?|awards?)\b|(?:कामगिरी|उपलब्धि|उपलब्धियां|बक्षिसे)",
    re.I,
)

# Simple status qualifiers
_STATUS_VERIFIED_RE = re.compile(r"\b(?:verified|approved)\b|(?:पडताळलेली|सत्यापित)", re.I)
_STATUS_PENDING_RE = re.compile(r"\b(?:pending|unverified)\b|(?:प्रलंबित|पेंडिंग)", re.I)
_STATUS_REJECTED_RE = re.compile(r"\b(?:rejected|declined)\b|(?:नाकारलेली|अस्वीकृत)", re.I)
_WINNERS_RE = re.compile(r"\b(?:only\s+winners?|winners?\s+only|just\s+winners?|winners?)\b|(?:विजेते)", re.I)


@dataclass(frozen=True)
class DirectIntent:
    tool: str
    arguments: dict[str, Any]


def _extract_department(text: str) -> str | None:
    for pat, canonical in _DEPT_MAP:
        if pat.search(text):
            return canonical
    return None


def _extract_status(text: str) -> str | None:
    if _STATUS_VERIFIED_RE.search(text):
        return "VERIFIED"
    if _STATUS_PENDING_RE.search(text):
        return "PENDING"
    if _STATUS_REJECTED_RE.search(text):
        return "REJECTED"
    return None


def route_direct_intent(principal: PrincipalContext, message: str) -> DirectIntent | None:
    """Return a validated DirectIntent when the message is an unambiguous read-only request,
    otherwise return None so Qwen handles semantic reasoning or clarification.
    """
    text = message.strip()
    if not text:
        return None

    # Keep direct routing strictly for concise, unambiguous read-only queries
    words = text.split()
    if len(words) > 12:
        return None

    if _COMPLEX_OR_WRITE_RE.search(text):
        return None

    if not _ACTION_RE.search(text):
        return None

    has_own = bool(_OWN_RE.search(text))
    dept = _extract_department(text)
    year_m = _YEAR_RE.search(text)
    academic_year = year_m.group(1) if year_m else None
    status = _extract_status(text)
    winners_only = bool(_WINNERS_RE.search(text))

    # 1. Pending submissions (own scope)
    if _PENDING_SUB_RE.search(text):
        if principal.role_key in ("STUDENT", "FACULTY"):
            return DirectIntent(tool="get_my_pending_submissions", arguments={})
        return None

    # 2. Pending verifications queue (faculty/coordinator/admin)
    if _PENDING_VER_RE.search(text):
        args: dict[str, Any] = {}
        if dept:
            args["department"] = dept
        return DirectIntent(tool="get_pending_verifications", arguments=args)

    # 3. Department / Institution statistics
    if _DEPT_STATS_RE.search(text):
        args = {}
        if dept:
            args["department"] = dept
        if academic_year:
            args["academicYear"] = academic_year
        return DirectIntent(tool="get_department_statistics", arguments=args)

    # 4. Event participation
    if _EVENT_PART_RE.search(text):
        args = {}
        if dept:
            args["department"] = dept
        if academic_year:
            args["academicYear"] = academic_year
        return DirectIntent(tool="get_event_participation", arguments=args)

    # 5. Profile summary
    if _PROFILE_RE.search(text) and (has_own or len(words) <= 4):
        return DirectIntent(tool="get_my_profile", arguments={})

    # 6. Faculty publications
    if _PUBLICATIONS_RE.search(text):
        args = {}
        if dept:
            args["department"] = dept
        if academic_year:
            args["academicYear"] = academic_year
        return DirectIntent(tool="get_faculty_publications", arguments=args)

    # 7. Certifications (own scope for student/faculty)
    if _CERTIFICATIONS_RE.search(text):
        if principal.role_key in ("STUDENT", "FACULTY"):
            args = {}
            if status:
                args["status"] = status
            return DirectIntent(tool="get_my_certifications", arguments=args)
        return None

    # 8. Achievement statistics (coordinator/admin or explicit stats/dept/winners)
    if _ACH_STATS_RE.search(text) or (
        _ACHIEVEMENTS_RE.search(text)
        and principal.role_key in ("COORDINATOR", "INSTITUTION_ADMIN")
        and not has_own
    ):
        args = {}
        if dept:
            args["department"] = dept
        if academic_year:
            args["academicYear"] = academic_year
        if winners_only:
            args["includeWinners"] = True
        return DirectIntent(tool="get_achievement_statistics", arguments=args)

    # 9. Own achievements (student)
    if _ACHIEVEMENTS_RE.search(text) and (has_own or principal.role_key == "STUDENT"):
        args = {}
        if status:
            args["status"] = status
        if academic_year:
            args["academicYear"] = academic_year
        return DirectIntent(tool="get_my_achievements", arguments=args)

    return None


def quick_actions_for_role(principal: PrincipalContext) -> list[str]:
    """Authorized quick-action suggestions shown during low-memory / basic mode."""
    if principal.role_key == "STUDENT":
        return [
            "Show my achievements",
            "Show my certifications",
            "Show my pending submissions",
            "Show my profile",
        ]
    if principal.role_key == "FACULTY":
        return [
            "Show my publications",
            "Show pending verifications",
            "Show my certifications",
            "Show my profile",
        ]
    if principal.role_key == "COORDINATOR":
        return [
            "Show department statistics",
            "Show pending verifications",
            "Show achievement statistics",
            "Show event participation",
        ]
    return [
        "Show institution statistics",
        "Show pending verifications",
        "Show achievement statistics",
        "Show event participation",
    ]
