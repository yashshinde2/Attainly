"""Sprint 9.8.3 — Zero-inference routing, multilingual support, lazy imports, and low-memory fallback."""

from __future__ import annotations

import asyncio
import json
import sys
from unittest.mock import AsyncMock, patch

from app.assistant.decision_schemas import OrchestrateRequest, PrincipalContext
from app.assistant.intent_router import quick_actions_for_role, route_direct_intent
from app.assistant.orchestrator import AssistantOrchestrator
from app.llm.runtime_manager import RuntimeState, runtime_manager


def _principal(role_key: str, dept: str | None = None, depts: list[str] | None = None) -> PrincipalContext:
    return PrincipalContext(
        user_id=f"u_{role_key.lower()}",
        institution_id="inst_test",
        role_key=role_key,  # type: ignore[arg-type]
        first_name="Alex",
        department=dept,
        authorized_departments=depts or ([] if not dept else [dept]),
    )


def _run(coro):
    return asyncio.run(coro)


def test_lazy_imports_no_torch_or_pymupdf_on_startup():
    """Importing app.main must not eagerly load torch, transformers, or pymupdf."""
    for mod in ("torch", "transformers", "pymupdf"):
        assert mod not in sys.modules, f"{mod} should not be eagerly imported at startup"


def test_direct_intent_english_student():
    p = _principal("STUDENT")
    assert route_direct_intent(p, "Show my achievements") == route_direct_intent(p, "list my achievements")
    r = route_direct_intent(p, "Show my achievements")
    assert r is not None and r.tool == "get_my_achievements"

    r2 = route_direct_intent(p, "List my certificates")
    assert r2 is not None and r2.tool == "get_my_certifications"

    r3 = route_direct_intent(p, "Show my verified certificates")
    assert r3 is not None and r3.tool == "get_my_certifications" and r3.arguments.get("status") == "VERIFIED"

    r4 = route_direct_intent(p, "Show my pending submissions")
    assert r4 is not None and r4.tool == "get_my_pending_submissions"

    r5 = route_direct_intent(p, "Show my profile")
    assert r5 is not None and r5.tool == "get_my_profile"


def test_direct_intent_faculty_coordinator_admin():
    fac = _principal("FACULTY")
    assert route_direct_intent(fac, "Show my publications").tool == "get_faculty_publications"
    assert route_direct_intent(fac, "Show pending verifications").tool == "get_pending_verifications"

    coord = _principal("COORDINATOR", dept="Computer Science")
    d = route_direct_intent(coord, "Show department statistics")
    assert d is not None and d.tool == "get_department_statistics"

    ev = route_direct_intent(coord, "Show event participation")
    assert ev is not None and ev.tool == "get_event_participation"

    adm = _principal("INSTITUTION_ADMIN")
    ach = route_direct_intent(adm, "Show achievement statistics only winners")
    assert ach is not None and ach.tool == "get_achievement_statistics" and ach.arguments.get("includeWinners") is True


def test_direct_intent_multilingual():
    stu = _principal("STUDENT")
    assert route_direct_intent(stu, "माझी प्रमाणपत्रे दाखवा.").tool == "get_my_certifications"
    assert route_direct_intent(stu, "Maze certificates dakhav.").tool == "get_my_certifications"
    assert route_direct_intent(stu, "मेरे certificates दिखाओ.").tool == "get_my_certifications"
    assert route_direct_intent(stu, "माझे achievements दाखव.").tool == "get_my_achievements"
    assert route_direct_intent(stu, "Pending submissions किती आहेत?").tool == "get_my_pending_submissions"

    adm = _principal("INSTITUTION_ADMIN")
    comp = route_direct_intent(adm, "Computer department che achievements dakhav.")
    assert comp is not None and comp.tool == "get_achievement_statistics" and comp.arguments.get("department") == "Computer Science"


def test_complex_and_write_requests_not_direct_routed():
    adm = _principal("INSTITUTION_ADMIN")
    assert route_direct_intent(adm, "Generate an achievement report for 2025-26 in Excel") is None
    assert route_direct_intent(adm, "Compare department participation between 2024 and 2025") is None
    assert route_direct_intent(adm, "Why did hackathon participation drop last year?") is None
    assert route_direct_intent(adm, "Create an event for AI Summit") is None
    assert route_direct_intent(adm, "Write a python hello world program.") is None


def test_routine_query_succeeds_without_llm_under_low_memory():
    """Even when Qwen raises MemoryError, 'Show my achievements' executes with used_llm=0."""
    orch = AssistantOrchestrator()
    req = OrchestrateRequest(
        principal=_principal("STUDENT"),
        conversation_id="s983_no_llm",
        message="Show my achievements",
    )
    with patch("app.assistant.orchestrator._decide_with_llm", new_callable=AsyncMock) as mock_llm:
        mock_llm.side_effect = MemoryError("Advanced AI is temporarily unavailable.")
        res = _run(orch.orchestrate(req))
        mock_llm.assert_not_called()
        assert res.action == "call_tool"
        assert res.tool == "get_my_achievements"
        assert res.timings_ms.get("used_llm") == 0


def test_authorization_still_enforced_on_direct_routing():
    """Student asking 'Show department statistics' must still be denied without invoking LLM."""
    orch = AssistantOrchestrator()
    req = OrchestrateRequest(
        principal=_principal("STUDENT"),
        conversation_id="s983_auth",
        message="Show department statistics",
    )
    with patch("app.assistant.orchestrator._decide_with_llm", new_callable=AsyncMock) as mock_llm:
        res = _run(orch.orchestrate(req))
        mock_llm.assert_not_called()
        assert res.action == "permission_denied"
        assert res.timings_ms.get("used_llm") == 0


def test_coordinator_missing_scope_denied_on_direct_routing():
    orch = AssistantOrchestrator()
    req = OrchestrateRequest(
        principal=_principal("COORDINATOR", dept=None, depts=[]),
        conversation_id="s983_coord_deny",
        message="Show department statistics",
    )
    res = _run(orch.orchestrate(req))
    assert res.action == "permission_denied"


def test_complex_query_low_memory_graceful_fallback():
    """Stream must emit friendly message + role quick actions (no raw GB or RUN_ERROR)."""
    orch = AssistantOrchestrator()
    p = _principal("STUDENT")
    req = OrchestrateRequest(
        principal=p,
        conversation_id="s983_low_mem_stream",
        message="Why did my hackathon participation count change last semester?",
    )

    async def collect():
        events = []
        with (
            patch.object(runtime_manager, "acquire_llm_slot", new_callable=AsyncMock),
            patch.object(runtime_manager, "release_llm_slot"),
            patch("app.assistant.orchestrator._decide_with_llm", new_callable=AsyncMock) as mock_llm,
        ):
            mock_llm.side_effect = MemoryError("raw internal 1.3 GB free")
            async for chunk in orch.orchestrate_stream(req):
                line = chunk.strip()
                if line.startswith("data: "):
                    events.append(json.loads(line[6:]))
        return events

    events = _run(collect())
    types = [e["type"] for e in events]
    assert "RUN_ERROR" not in types
    assert "RUN_FINISHED" in types
    text_ev = next(e for e in events if e["type"] == "TEXT_MESSAGE_CONTENT")
    assert "1.3 GB" not in text_ev["delta"]
    assert "Advanced AI is temporarily unavailable" in text_ev["delta"]
    ui_ev = next(e for e in events if e["type"] == "CUSTOM" and e["name"] == "ui_components")
    opts = ui_ev["value"]["components"][0]["options"]
    assert opts == quick_actions_for_role(p)
    assert runtime_manager.state == RuntimeState.LOW_MEMORY
