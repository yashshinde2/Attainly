"""Configurable model profile registry.

Only qwen35-4b is installed in Sprint 9.6.2. gemma4-e4b and nemotron3-nano-4b
are registered as inactive future profiles and are NOT downloaded or claimed tested.
"""

from __future__ import annotations

import os
from pathlib import Path

from .base import ModelCapabilities, ModelProfile

DEFAULT_MODEL_DIR = Path(
    os.environ.get("ATTAINLY_LLM_MODEL_DIR", r"D:\Attainly-AI\assistant\models")
)

MODEL_PROFILES: dict[str, ModelProfile] = {
    "qwen35-4b": ModelProfile(
        id="qwen35-4b",
        display_name="Qwen3.5 4B (Q4_K_M)",
        provider="llamacpp",
        filename="Qwen3.5-4B-Q4_K_M.gguf",
        context_size=int(os.environ.get("ATTAINLY_LLM_CONTEXT_SIZE", "4096")),
        default_threads=int(os.environ.get("ATTAINLY_LLM_THREADS", "4")),
        chat_template=None,  # Uses GGUF embedded Qwen3.5 chat template
        reasoning_mode=os.environ.get("ATTAINLY_LLM_REASONING", "off"),
        tool_calling_mode="native",
        json_schema_supported=True,
        stop_tokens=(),
        default_max_tokens=512,
        max_allowed_tokens=2048,
        default_temperature=0.2,
        multimodal=False,
        enabled_in_registry=True,
        license="Apache-2.0",
        capabilities=ModelCapabilities(
            streaming=True,
            structured_json=True,
            tool_calling=True,
            reasoning_toggle=True,
            multimodal=False,
            max_context_size=4096,
        ),
    ),
    "gemma4-e4b": ModelProfile(
        id="gemma4-e4b",
        display_name="Google Gemma 4 E4B (future profile — not installed)",
        provider="llamacpp",
        filename="gemma-4-E4B-it-Q4_K_M.gguf",
        context_size=4096,
        default_threads=4,
        chat_template=None,
        reasoning_mode="off",
        tool_calling_mode="native",
        json_schema_supported=True,
        enabled_in_registry=False,
        license="Gemma",
        capabilities=ModelCapabilities(
            streaming=True,
            structured_json=True,
            tool_calling=True,
            reasoning_toggle=False,
            multimodal=False,
            max_context_size=4096,
        ),
    ),
    "nemotron3-nano-4b": ModelProfile(
        id="nemotron3-nano-4b",
        display_name="NVIDIA Nemotron 3 Nano 4B (future profile — not installed)",
        provider="llamacpp",
        filename="Nemotron-3-Nano-4B-Q4_K_M.gguf",
        context_size=4096,
        default_threads=4,
        chat_template=None,
        reasoning_mode="off",
        tool_calling_mode="native",
        json_schema_supported=True,
        enabled_in_registry=False,
        license="NVIDIA",
        capabilities=ModelCapabilities(
            streaming=True,
            structured_json=True,
            tool_calling=True,
            reasoning_toggle=True,
            multimodal=False,
            max_context_size=4096,
        ),
    ),
}


def get_model_profile(model_id: str | None = None) -> ModelProfile:
    selected = (model_id or os.environ.get("ATTAINLY_LLM_MODEL", "qwen35-4b")).strip()
    if selected not in MODEL_PROFILES:
        available = ", ".join(sorted(MODEL_PROFILES.keys()))
        raise ValueError(f"Unknown model profile '{selected}'. Known profiles: {available}")
    return MODEL_PROFILES[selected]


def resolve_model_path(profile: ModelProfile) -> Path:
    return DEFAULT_MODEL_DIR / profile.filename


def list_public_profiles() -> list[dict]:
    """Public-safe metadata only: NEVER returns local filesystem paths or secrets."""
    active_id = os.environ.get("ATTAINLY_LLM_MODEL", "qwen35-4b").strip()
    items = []
    for p in MODEL_PROFILES.values():
        installed = resolve_model_path(p).exists()
        items.append(
            {
                "id": p.id,
                "display_name": p.display_name,
                "provider": p.provider,
                "context_size": p.context_size,
                "reasoning_mode": p.reasoning_mode,
                "tool_calling_mode": p.tool_calling_mode,
                "json_schema_supported": p.json_schema_supported,
                "multimodal": p.multimodal,
                "license": p.license,
                "installed": installed,
                "active": p.id == active_id,
                "enabled": p.enabled_in_registry,
            }
        )
    return items
