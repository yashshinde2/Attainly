"""Shared resource manager coordinating PaddleOCR-VL and local LLM workloads.

Ensures at most one heavy model occupies RAM/CPU at a time on 16 GB laptops:
- Lazy initialization (nothing loaded at login or dashboard navigation)
- Configurable idle unloading
- Safe mutual exclusion between PaddleOCR and LLM inference
- Clean shutdown releasing child processes
"""

from __future__ import annotations

import asyncio
import os
import threading
import time
from typing import Any

from .base import LLMAdapter
from .llamacpp import LlamaCppAdapter
from .model_registry import get_model_profile

IDLE_UNLOAD_SECONDS = max(30, int(os.environ.get("ATTAINLY_LLM_IDLE_TIMEOUT", "180")))


class SharedRuntimeManager:
    def __init__(self) -> None:
        self._adapter: LLMAdapter | None = None
        self._init_lock = threading.Lock()
        self._workload_lock = asyncio.Lock()
        self._reaper_task: asyncio.Task[None] | None = None

    def get_adapter(self) -> LLMAdapter:
        with self._init_lock:
            if self._adapter is None:
                profile = get_model_profile()
                if profile.provider != "llamacpp":
                    raise ValueError(f"Unsupported LLM provider: {profile.provider}")
                self._adapter = LlamaCppAdapter(profile)
            return self._adapter

    def start_reaper(self) -> None:
        if self._reaper_task is not None and not self._reaper_task.done():
            return
        try:
            loop = asyncio.get_running_loop()
            self._reaper_task = loop.create_task(self._idle_reaper_loop())
        except RuntimeError:
            pass

    async def _idle_reaper_loop(self) -> None:
        poll_s = min(15, max(5, IDLE_UNLOAD_SECONDS // 4))
        while True:
            await asyncio.sleep(poll_s)
            adapter = self._adapter
            if adapter is None or self._workload_lock.locked():
                continue
            if isinstance(adapter, LlamaCppAdapter) and adapter.is_loaded:
                if time.monotonic() - adapter.last_used >= IDLE_UNLOAD_SECONDS:
                    await adapter.unload_model()

    async def acquire_llm_slot(self) -> None:
        """Unload PaddleOCR (if loaded) before loading/running the LLM."""
        await self._workload_lock.acquire()
        try:
            from ..model_manager import model_manager as ocr_manager

            if ocr_manager.is_loaded and not ocr_manager.is_busy:
                ocr_manager.unload()
        except Exception:
            pass

    def release_llm_slot(self) -> None:
        if self._workload_lock.locked():
            self._workload_lock.release()

    async def unload_llm_if_idle(self) -> None:
        if self._adapter is not None and not self._workload_lock.locked():
            await self._adapter.unload_model()

    async def shutdown(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            self._reaper_task = None
        if isinstance(self._adapter, LlamaCppAdapter):
            await self._adapter.aclose()
        self._adapter = None

    async def status(self) -> dict[str, Any]:
        adapter = self.get_adapter()
        health = await adapter.health()
        return {
            **health,
            "busy": self._workload_lock.locked(),
            "idle_unload_seconds": IDLE_UNLOAD_SECONDS,
            "metrics": adapter.get_metrics(),
        }


runtime_manager = SharedRuntimeManager()
