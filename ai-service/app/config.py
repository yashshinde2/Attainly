"""Configuration for the local Attainly PaddleOCR-VL-1.8 FastAPI service."""

from __future__ import annotations

import os
from pathlib import Path


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except ValueError:
        return default


MODEL_DIR = Path(
    os.environ.get("ATTAINLY_AI_MODEL_DIR", r"D:\Attainly-AI\models\paddleocr-vl-1.8")
)
SERVICE_TOKEN = os.environ.get("ATTAINLY_AI_SERVICE_TOKEN", "").strip()
CPU_THREADS = max(1, min(16, _env_int("ATTAINLY_AI_CPU_THREADS", 4)))
MAX_PIXELS = max(65_536, _env_int("ATTAINLY_AI_MAX_PIXELS", 256 * 28 * 28))
MAX_NEW_TOKENS = max(64, min(1024, _env_int("ATTAINLY_AI_MAX_NEW_TOKENS", 384)))
MAX_FILE_BYTES = max(1024, _env_int("ATTAINLY_AI_MAX_FILE_BYTES", 10 * 1024 * 1024))
MAX_PDF_PAGES = max(1, min(5, _env_int("ATTAINLY_AI_MAX_PDF_PAGES", 2)))
IDLE_UNLOAD_SECONDS = max(15, _env_int("ATTAINLY_AI_IDLE_UNLOAD_SECONDS", 120))
HOST = os.environ.get("ATTAINLY_AI_HOST", "127.0.0.1")
PORT = _env_int("ATTAINLY_AI_PORT", 8010)
ALLOWED_MIMES = {"image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"}
