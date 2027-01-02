"""Centralized cross-platform path resolution for the Attainly Python AI service.

Supports Windows x64 and Linux x86_64 without hardcoded drive letters or .exe
assumptions. Preserves existing Windows D:\\Attainly-AI workspace when present,
otherwise defaults to ~/Attainly-AI on both Linux and clean Windows setups.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

IS_WINDOWS = sys.platform == "win32"


def ai_workspace_root() -> Path:
    override = os.environ.get("ATTAINLY_AI_WORKSPACE", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    if IS_WINDOWS and Path(r"D:\Attainly-AI").exists():
        return Path(r"D:\Attainly-AI")
    return Path.home() / "Attainly-AI"


def shared_models_root() -> Path | None:
    override = os.environ.get("ATTAINLY_SHARED_MODELS_DIR", "").strip()
    return Path(override).expanduser().resolve() if override else None


def ocr_model_dir() -> Path:
    override = os.environ.get("ATTAINLY_AI_MODEL_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    shared = shared_models_root()
    if shared is not None:
        return shared / "paddleocr-vl-1.8"
    return ai_workspace_root() / "models" / "paddleocr-vl-1.8"


def llm_model_dir() -> Path:
    override = os.environ.get("ATTAINLY_LLM_MODEL_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    shared = shared_models_root()
    if shared is not None:
        return shared / "assistant" / "models"
    return ai_workspace_root() / "assistant" / "models"


def llama_server_bin() -> Path:
    override = os.environ.get("ATTAINLY_LLAMA_SERVER_BIN", "").strip()
    if override:
        return Path(override).expanduser()
    runtime_override = os.environ.get("ATTAINLY_LLAMA_RUNTIME_DIR", "").strip()
    runtime_dir = (
        Path(runtime_override).expanduser()
        if runtime_override
        else ai_workspace_root() / "assistant" / "runtime" / "b13837"
    )
    exe_name = "llama-server.exe" if IS_WINDOWS else "llama-server"
    return runtime_dir / exe_name
