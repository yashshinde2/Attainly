"""Sprint 9.8.1 — Regression tests for honorific greetings, 19.3s refusal, and duplicate cards."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-service"))

from app.assistant.decision_schemas import OrchestrateRequest, PrincipalContext
from app.assistant.domain_guard import route_level0
from app.assistant.orchestrator import orchestrator


def _p(role: str = "INSTITUTION_ADMIN", first_name: str | None = "Dr. Aditya Patil") -> PrincipalContext:
    return PrincipalContext(user_id="reg_u", institution_id="inst_1", role_key=role, first_name=first_name)


class TestSprint981Regressions(unittest.TestCase):
    def test_honorific_stripping_and_greeting_punctuation(self) -> None:
        self.assertEqual(route_level0(_p(first_name="Dr. Aditya Patil"), "hello").message, "Hello, Aditya. How can I help you with Attainly today?")
        self.assertEqual(route_level0(_p(first_name="Prof. Sneha Deshmukh"), "hi").message, "Hello, Sneha. How can I help you with Attainly today?")
        self.assertEqual(route_level0(_p(first_name="Shri Rajesh Kulkarni"), "hello").message, "Hello, Rajesh. How can I help you with Attainly today?")
        self.assertEqual(route_level0(_p(first_name="Dr."), "hello").message, "Hello! How can I help you with Attainly today?")
        self.assertEqual(route_level0(_p(first_name=""), "hello").message, "Hello! How can I help you with Attainly today?")
        self.assertEqual(route_level0(_p(first_name="आरव पाटील"), "hello").message, "Hello, आरव. How can I help you with Attainly today?")

    def test_python_hello_world_and_paraphrases_refused_zero_llm_single_message(self) -> None:
        async def run():
            for prompt in [
                "Write a python hello world program.",
                "Write me a Java program.",
                "Generate code for factorial.",
                "Can you create a C++ calculator?",
                "Give me a sample programming solution.",
                "Tell me a joke.",
                "Write a poem.",
                "Explain general computer science concepts.",
            ]:
                r = await orchestrator.orchestrate(
                    OrchestrateRequest(principal=_p(), conversation_id="reg_c1", message=prompt)
                )
                self.assertEqual(r.timings_ms["used_llm"], 0, prompt)
                self.assertEqual(r.action, "unsupported_request", prompt)
                # No duplicate nested text card!
                self.assertEqual(r.components, [], prompt)

        asyncio.run(run())

    def test_legitimate_programming_institutional_queries_not_rejected(self) -> None:
        for prompt in [
            "Show my Python certifications.",
            "Show Java programming workshops.",
            "Show coding competition achievements.",
            "Generate a report of Python workshops.",
            "List students participating in programming competitions.",
            "Find my machine learning certificate.",
            "How many artificial intelligence workshops were conducted?",
        ]:
            self.assertIsNone(route_level0(_p(), prompt), prompt)


if __name__ == "__main__":
    unittest.main()
