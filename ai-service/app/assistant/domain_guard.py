"""Level 0 zero-LLM request router, domain guard, and role-specific quick responses.

Handles obvious, low-cost interactions WITHOUT starting llama-server or calling Qwen:
- Greetings ("hi", "hello", "namaste", "नमस्कार", "नमस्ते")
- Thanks & goodbye
- Capability help ("what can you do", "help")
- Direct safe allowlisted navigation ("open my certifications", "go to verifications")
- Clearly out-of-scope general-purpose requests (coding homework, essays, jokes,
  weather, trivia, shopping, financial/medical/legal advice)

Crucially preserves legitimate institutional requests mentioning technical subjects
such as Python, Java, React, AI, ML, etc. (e.g. "Show my Python certificates").
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .decision_schemas import PrincipalContext

OUT_OF_SCOPE_MESSAGE = (
    "I'm Attainly AI. I can help you with achievements, certifications, documents, "
    "events, verification, reports and other institutional activities."
)

# Institutional context signals — when present, never reject as out-of-scope!
_INSTITUTIONAL_SIGNAL_RE = re.compile(
    r"\b(?:certificat(?:e|es|ion|ions)|achievement(?:s)?|award(?:s)?|hackathon(?:s)?|"
    r"workshop(?:s)?|webinar(?:s)?|bootcamp(?:s)?|fdp|sttp|seminar(?:s)?|symposium|"
    r"event(?:s)?|participat(?:ion|ed|e|ants?)|report(?:s)?|export(?:s)?|excel|pdf|csv|"
    r"verif(?:y|ication|ications|ied)|pending|overdue|submission(?:s)?|publication(?:s)?|"
    r"patent(?:s)?|grant(?:s)?|consultancy|faculty|student(?:s)?|department(?:s)?|"
    r"coordinator|admin|naac|nba|nirf|accreditation|evidence|document(?:s)?|dossier|"
    r"resume|cv|internship(?:s)?|project(?:s)?|profile|statistic(?:s)?|analytics|"
    r"my\s+\w+|our\s+\w+|attainly|campaign(?:s)?|data\s+collection)\b|"
    r"(?:प्रमाणपत्र|कामगिरी|अहवाल|पडताळणी|कार्यक्रम|विभाग|प्रकाशने|विद्यार्थी|उपलब्धि|रिपोर्ट|वेरिफिकेशन)",
    re.I,
)

# Clear greetings (whole message short greeting only)
_GREETING_RE = re.compile(
    r"^(?:hi+|hello+|hey+|good\s+(?:morning|afternoon|evening)|namaste|namaskar|"
    r"नमस्कार|नमस्ते|हेलो|हाय)[\s!.,?]*$",
    re.I,
)
_THANKS_RE = re.compile(
    r"^(?:thanks?(?:\s+you)?(?:\s+so\s+much)?|thank\s+u|dhanyavad|धन्यवाद|शुक्रिया|आभार)[\s!.,]*$",
    re.I,
)
_GOODBYE_RE = re.compile(
    r"^(?:bye+|goodbye|see\s+you|take\s+care|exit|quit)[\s!.,]*$",
    re.I,
)
_HELP_RE = re.compile(
    r"^(?:help|what\s+can\s+you\s+do\??|who\s+are\s+you\??|capabilities|how\s+to\s+use(?:\s+attainly)?\??|"
    r"तुम्ही\s+काय\s+करू\s+शकता\??|आप\s+क्या\s+कर\s+सकते\s+हैं\??)[\s!.,?]*$",
    re.I,
)

# Compositional general-purpose out-of-scope guard (checked ONLY when no institutional signal exists).
# Matches verb + short phrase + coding/writing artifact so paraphrases like
# "Write a python hello world program." or "Can you create a C++ calculator?" are refused at Level 0.
_OUT_OF_SCOPE_RE = re.compile(
    r"\b(?:write|generate|create|give\s+me|build|code|solve|implement|make)\b[\s\w+#.\-]{0,45}\b(?:"
    r"program|script|function|calculator|hello\s+world|algorithm|factorial|fibonacci|"
    r"essay|poem|story|joke|song|haiku|recipe|workout|diet\s+plan)\b|"
    r"\b(?:write|generate|create|give\s+me)\b[\s\w+#.\-]{0,25}\b(?:code|solution)\b|"
    r"\b(?:explain\s+(?:general\s+|basic\s+)?(?:artificial\s+intelligence|machine\s+learning|react|python|java|quantum|blockchain|relativity|computer\s+science)|"
    r"tell\s+me\s+a\s+joke|what(?:'s|\s+is)\s+(?:today'?s\s+)?weather|weather\s+forecast|cricket\s+score|stock\s+price|"
    r"buy\s+(?:a\s+)?(?:laptop|phone|shoes)|medical\s+advice|legal\s+advice|financial\s+advice|"
    r"capital\s+of\s+\w+|who\s+won\s+the\s+(?:world\s+cup|match|election)|translate\s+to\s+french)\b",
    re.I,
)

# Direct allowlisted navigation intents (zero LLM)
_NAV_PATTERNS: list[tuple[re.Pattern[str], str, str, frozenset[str]]] = [
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:my\s+)?certifications?\.?$", re.I), "Open Certifications", "/student/certifications", frozenset({"STUDENT"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:my\s+)?documents?\.?$", re.I), "Open Documents", "/student/documents", frozenset({"STUDENT"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:my\s+)?resume(?:\s+builder)?\.?$", re.I), "Open Resume Builder", "/student/resume", frozenset({"STUDENT"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:my\s+)?cv\.?$", re.I), "Open Academic CV", "/faculty/cv", frozenset({"FACULTY"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:my\s+)?(?:fdp|development(?:\s+programs?)?)\.?$", re.I), "Open Faculty Development", "/faculty/development", frozenset({"FACULTY"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:report\s+studio|reports?)\.?$", re.I), "Open Reports", "/admin/reports", frozenset({"COORDINATOR", "INSTITUTION_ADMIN"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:verifications?\s+queue|verifications?)\.?$", re.I), "Open Verifications", "/admin/verifications", frozenset({"FACULTY", "COORDINATOR", "INSTITUTION_ADMIN"})),
    (re.compile(r"^(?:open|go\s+to|navigate\s+to|show)\s+(?:events?\s+page|events?\s+management)\.?$", re.I), "Open Events", "/admin/events", frozenset({"INSTITUTION_ADMIN"})),
]


@dataclass
class Level0Decision:
    action: str  # "answer" | "unsupported_request"
    message: str
    components: list[dict[str, Any]]
    domain_refusal: bool = False


def role_capabilities_summary(principal: PrincipalContext) -> str:
    if principal.role_key == "STUDENT":
        return "I can help you review your achievements, certifications, pending submissions, documents, and resume."
    if principal.role_key == "FACULTY":
        return "I can help you review your publications, certifications, development programs, and assigned verification queues."
    if principal.role_key == "COORDINATOR":
        dept = principal.department or "your assigned department"
        return f"I can help you with {dept} statistics, pending verifications, department reports, and data collection requests."
    return "I can help you with institution analytics, event participation, pending verifications, reports, evidence exports, and data collection requests."


_HONORIFICS = frozenset(
    {"dr", "dr.", "prof", "prof.", "professor", "mr", "mr.", "mrs", "mrs.", "ms", "ms.", "mx", "mx.", "shri", "smt", "smt.", "sir", "madam"}
)


def _clean_first_name(raw: str | None) -> str:
    for tok in (raw or "").strip().split():
        if tok.lower() in _HONORIFICS:
            continue
        cleaned = tok.rstrip(",.;:!?")
        if cleaned:
            return cleaned
    return ""


def route_level0(principal: PrincipalContext, message: str) -> Level0Decision | None:
    text = message.strip()
    if not text:
        return None

    # 1. Greetings (honorific-safe personalized with trusted first_name when available)
    if _GREETING_RE.match(text):
        first = _clean_first_name(principal.first_name)
        greeting = (
            f"Hello, {first}. How can I help you with Attainly today?"
            if first
            else "Hello! How can I help you with Attainly today?"
        )
        return Level0Decision(
            action="answer",
            message=greeting,
            components=[],
        )

    # 2. Thanks / Goodbye
    if _THANKS_RE.match(text):
        msg = "You're welcome. Let me know if you need anything else in Attainly."
        return Level0Decision(action="answer", message=msg, components=[])

    if _GOODBYE_RE.match(text):
        msg = "Goodbye. Your current session will clear when you sign out."
        return Level0Decision(action="answer", message=msg, components=[])

    # 3. Capabilities / Help
    if _HELP_RE.match(text):
        msg = role_capabilities_summary(principal)
        return Level0Decision(action="answer", message=msg, components=[])

    # 4. Direct safe navigation (zero LLM, role-gated!)
    for pat, label, route, allowed_roles in _NAV_PATTERNS:
        if pat.match(text):
            if principal.role_key not in allowed_roles:
                continue  # Fall through so auth/LLM handles denial cleanly
            msg = f"You can go directly to {label}."
            return Level0Decision(
                action="answer",
                message=msg,
                components=[{"type": "navigation_action", "label": label, "route": route}],
            )

    # 5. Clearly out-of-scope general requests (ONLY when no institutional context signal is present!)
    if not _INSTITUTIONAL_SIGNAL_RE.search(text) and _OUT_OF_SCOPE_RE.search(text):
        return Level0Decision(
            action="unsupported_request",
            message=OUT_OF_SCOPE_MESSAGE,
            components=[],
            domain_refusal=True,
        )

    return None
