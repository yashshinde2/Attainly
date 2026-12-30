"""Unit tests for the plug-and-play LLM registry, schemas, and adapter interfaces."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-service"))

from app.assistant.schemas import AssistantChatRequest, AssistantStructuredRequest
from app.llm.base import ModelCapabilities
from app.llm.model_registry import get_model_profile, list_public_profiles


class TestAssistantFoundation(unittest.TestCase):
    def test_default_profile_is_qwen35_4b(self) -> None:
        profile = get_model_profile("qwen35-4b")
        self.assertEqual(profile.id, "qwen35-4b")
        self.assertEqual(profile.provider, "llamacpp")
        self.assertEqual(profile.license, "Apache-2.0")
        self.assertTrue(profile.capabilities.streaming)
        self.assertTrue(profile.capabilities.structured_json)
        self.assertTrue(profile.capabilities.tool_calling)

    def test_inactive_future_profiles_registered_not_enabled(self) -> None:
        gemma = get_model_profile("gemma4-e4b")
        nemotron = get_model_profile("nemotron3-nano-4b")
        self.assertFalse(gemma.enabled_in_registry)
        self.assertFalse(nemotron.enabled_in_registry)

    def test_unknown_profile_raises(self) -> None:
        with self.assertRaises(ValueError):
            get_model_profile("nonexistent-model-xyz")

    def test_public_profiles_expose_no_filesystem_paths(self) -> None:
        profiles = list_public_profiles()
        self.assertGreaterEqual(len(profiles), 3)
        for p in profiles:
            self.assertNotIn("path", p)
            self.assertNotIn("filename", p)
            self.assertNotIn("model_dir", p)

    def test_chat_request_validation_enforces_limits(self) -> None:
        req = AssistantChatRequest(
            messages=[{"role": "user", "content": "Hello"}],
            max_tokens=256,
        )
        self.assertEqual(req.max_tokens, 256)
        with self.assertRaises(Exception):
            AssistantChatRequest(messages=[], max_tokens=256)
        with self.assertRaises(Exception):
            AssistantChatRequest(messages=[{"role": "user", "content": "Hi"}], max_tokens=99999)

    def test_structured_request_validation(self) -> None:
        req = AssistantStructuredRequest(
            messages=[{"role": "user", "content": "Classify"}],
            json_schema={"type": "object", "properties": {"a": {"type": "string"}}},
        )
        self.assertEqual(req.temperature, 0.0)


if __name__ == "__main__":
    unittest.main()
