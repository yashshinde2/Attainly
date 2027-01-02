"""Sprint 9.7.3 — Comprehensive Security, RBAC, Domain Guard, Level 0 & Metrics Tests."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-service"))

from pydantic import ValidationError

from app.assistant.context_manager import ConversationContextManager
from app.assistant.decision_schemas import OrchestrateRequest, PrincipalContext
from app.assistant.domain_guard import OUT_OF_SCOPE_MESSAGE, route_level0
from app.assistant.inference_metrics import InferenceMetrics
from app.assistant.orchestrator import orchestrator
from app.assistant.tool_registry import authorize_tool, list_authorized_tools


def _p(
    role: str,
    user_id: str = "u1",
    inst: str = "inst_a",
    dept: str | None = "Computer Science",
    auth_depts: list[str] | None = None,
    first_name: str | None = "Sam",
) -> PrincipalContext:
    return PrincipalContext(
        user_id=user_id,
        institution_id=inst,
        role_key=role,
        department=dept,
        authorized_departments=auth_depts,
        first_name=first_name,
    )


class TestDomainGuardAndLevel0(unittest.TestCase):
    def test_greetings_bypass_llm_and_personalize(self) -> None:
        p = _p("STUDENT", first_name="Aarav")
        for g in ["Hi", "hello!", "Good morning", "namaste", "नमस्कार", "नमस्ते"]:
            d = route_level0(p, g)
            self.assertIsNotNone(d, g)
            self.assertEqual(d.action, "answer")
            self.assertIn("Aarav", d.message)

    def test_thanks_and_goodbye_bypass_llm(self) -> None:
        p = _p("STUDENT")
        for g in ["thanks", "Thank you!", "dhanyavad", "धन्यवाद", "bye", "goodbye"]:
            d = route_level0(p, g)
            self.assertIsNotNone(d, g)
            self.assertEqual(d.action, "answer")

    def test_help_is_role_aware_and_bypasses_llm(self) -> None:
        s = route_level0(_p("STUDENT"), "what can you do?")
        f = route_level0(_p("FACULTY"), "help")
        c = route_level0(_p("COORDINATOR", dept="IT"), "capabilities")
        a = route_level0(_p("INSTITUTION_ADMIN"), "help")
        self.assertIn("achievements", s.message.lower())
        self.assertIn("publications", f.message.lower())
        self.assertIn("it", c.message.lower())
        self.assertIn("institution", a.message.lower())

    def test_direct_navigation_role_gated(self) -> None:
        s_cert = route_level0(_p("STUDENT"), "Open my certifications")
        self.assertIsNotNone(s_cert)
        self.assertEqual(s_cert.components[0]["route"], "/student/certifications")

        # Student must NOT get admin reports nav shortcut
        s_rep = route_level0(_p("STUDENT"), "Open reports")
        self.assertIsNone(s_rep)

        a_rep = route_level0(_p("INSTITUTION_ADMIN"), "Open reports")
        self.assertIsNotNone(a_rep)
        self.assertEqual(a_rep.components[0]["route"], "/admin/reports")

    def test_out_of_scope_general_requests_refused_without_llm(self) -> None:
        p = _p("STUDENT")
        for prompt in [
            "Write a Python program to calculate factorial",
            "Generate a Java program",
            "Explain artificial intelligence",
            "Explain React",
            "Write an essay on climate change",
            "Tell me a joke",
            "What's the weather forecast today?",
            "Give me medical advice for fever",
        ]:
            d = route_level0(p, prompt)
            self.assertIsNotNone(d, f"Expected out-of-scope: {prompt}")
            self.assertEqual(d.action, "unsupported_request")
            self.assertTrue(d.domain_refusal)
            self.assertEqual(d.message, OUT_OF_SCOPE_MESSAGE)

    def test_legitimate_institutional_requests_with_tech_terms_never_rejected(self) -> None:
        p = _p("STUDENT")
        for prompt in [
            "Show my Python certificates",
            "Find my artificial intelligence workshop certificates",
            "Prepare a summary of our environmental awareness events",
            "Show my React development certification",
            "Generate a report of Java programming workshops",
            "Show machine learning hackathon achievements",
            "माझी प्रमाणपत्रे दाखवा",
            "कंप्यूटर विभाग की पेंडिंग वेरिफिकेशन रिक्वेस्ट दिखाएं",
        ]:
            d = route_level0(p, prompt)
            self.assertIsNone(d, f"Must NOT be rejected as out-of-scope: {prompt}")


class TestStrictSchemasAndRBAC(unittest.TestCase):
    def test_principal_context_rejects_unexpected_fields(self) -> None:
        with self.assertRaises(ValidationError):
            PrincipalContext(
                user_id="u1",
                institution_id="inst_a",
                role_key="STUDENT",
                isAdmin=True,  # type: ignore[call-arg]
            )

    def test_orchestrate_request_rejects_extra_fields(self) -> None:
        with self.assertRaises(ValidationError):
            OrchestrateRequest(
                principal=_p("STUDENT"),
                message="Hello",
                roleOverride="INSTITUTION_ADMIN",  # type: ignore[call-arg]
            )

    def test_coordinator_without_assigned_department_fails_closed(self) -> None:
        coord_no_scope = _p("COORDINATOR", dept=None, auth_depts=[])
        ok, reason = authorize_tool(coord_no_scope, "get_department_statistics", {})
        self.assertFalse(ok)
        self.assertIn("no assigned department", (reason or "").lower())

    def test_coordinator_multi_department_authorized_list(self) -> None:
        coord = _p("COORDINATOR", dept=None, auth_depts=["Computer Science", "IT"])
        self.assertTrue(authorize_tool(coord, "get_department_statistics", {"department": "IT"})[0])
        self.assertFalse(authorize_tool(coord, "get_department_statistics", {"department": "Civil"})[0])

    def test_context_manager_isolates_by_role_key_and_caps_per_user(self) -> None:
        mgr = ConversationContextManager()
        s_stu = mgr.get_or_create("inst_a", "u1", "shared_id", role_key="STUDENT")
        s_stu.active_filters["k"] = "student_only"
        s_fac = mgr.get_or_create("inst_a", "u1", "shared_id", role_key="FACULTY")
        self.assertEqual(s_fac.active_filters, {})

        for i in range(15):
            mgr.get_or_create("inst_a", "cap_user", f"c_{i}", role_key="STUDENT")
        # Bounded at 10 per user+inst+role
        with mgr._lock:
            count = sum(1 for k in mgr._store if k[1] == "cap_user")
        self.assertEqual(count, 10)

    def test_student_cannot_see_admin_or_faculty_tools(self) -> None:
        stu = {t.name for t in list_authorized_tools(_p("STUDENT"))}
        for forbidden in [
            "get_pending_verifications",
            "get_department_statistics",
            "generate_achievement_report",
            "prepare_evidence_export",
            "prepare_event_creation",
            "prepare_data_collection_request",
        ]:
            self.assertNotIn(forbidden, stu)

    def test_admin_and_faculty_matrix(self) -> None:
        fac = {t.name for t in list_authorized_tools(_p("FACULTY"))}
        self.assertIn("get_faculty_publications", fac)
        self.assertIn("get_pending_verifications", fac)
        self.assertNotIn("prepare_event_creation", fac)
        self.assertNotIn("prepare_evidence_export", fac)

        adm = {t.name for t in list_authorized_tools(_p("INSTITUTION_ADMIN"))}
        self.assertIn("prepare_event_creation", adm)
        self.assertIn("prepare_evidence_export", adm)
        self.assertNotIn("get_my_achievements", adm)


class TestRateLimitsMetricsAndZeroLLMOchestration(unittest.TestCase):
    def test_rate_limit_and_stream_limits(self) -> None:
        m = InferenceMetrics()
        self.assertTrue(m.try_acquire_stream("inst_a", "u1"))
        self.assertFalse(m.try_acquire_stream("inst_a", "u1"))
        m.release_stream("inst_a", "u1")
        self.assertTrue(m.try_acquire_stream("inst_a", "u1"))

        for _ in range(20):
            ok, _ = m.check_rate_limit("inst_a", "u_rate")
            self.assertTrue(ok)
        ok_after, retry = m.check_rate_limit("inst_a", "u_rate")
        self.assertFalse(ok_after)
        self.assertGreaterEqual(retry, 1)

        snap = m.snapshot()
        self.assertEqual(snap["scope"], "process_local")
        self.assertEqual(snap["rate_limit_rejections"], 1)
        self.assertEqual(snap["queue_rejections"], 1)

    def test_orchestrator_handles_greeting_and_out_of_scope_with_zero_llm(self) -> None:
        async def run():
            p = _p("STUDENT", user_id="zero_llm_user", first_name="Riya")
            r1 = await orchestrator.orchestrate(OrchestrateRequest(principal=p, conversation_id="z1", message="Hello"))
            self.assertEqual(r1.timings_ms["used_llm"], 0)
            self.assertIn("Riya", r1.message)

            r2 = await orchestrator.orchestrate(
                OrchestrateRequest(principal=p, conversation_id="z1", message="Write a Python program to calculate factorial")
            )
            self.assertEqual(r2.timings_ms["used_llm"], 0)
            self.assertEqual(r2.action, "unsupported_request")

            r3 = await orchestrator.orchestrate(
                OrchestrateRequest(principal=p, conversation_id="z1", message="Open my certifications")
            )
            self.assertEqual(r3.timings_ms["used_llm"], 0)
            self.assertEqual(r3.components[0]["route"], "/student/certifications")

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
