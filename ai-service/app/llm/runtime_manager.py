"""Shared resource manager coordinating PaddleOCR-VL and local LLM workloads.

Ensures at most one heavy model occupies RAM/CPU at a time on 16 GB laptops:
- Lazy initialization (nothing loaded at login or dashboard navigation)
- Configurable idle unloading
- Safe mutual exclusion between PaddleOCR and LLM inference
- Clean shutdown releasing child processes
"""

from __future__ import annotations

import asyncio
from enum import Enum
import os
import threading
import time
from typing import Any

from .base import LLMAdapter
from .llamacpp import LlamaCppAdapter
from .model_registry import get_model_profile

IDLE_UNLOAD_SECONDS = max(30, int(os.environ.get("ATTAINLY_LLM_IDLE_TIMEOUT", "120")))
MAX_QUEUE_DEPTH = max(1, int(os.environ.get("ATTAINLY_LLM_MAX_QUEUE_DEPTH", "4")))
QUEUE_TIMEOUT_SECONDS = max(5.0, float(os.environ.get("ATTAINLY_LLM_QUEUE_TIMEOUT_SECONDS", "45")))


class RuntimeState(str, Enum):
    IDLE = "IDLE"
    LOADING = "LOADING"
    READY = "READY"
    BUSY = "BUSY"
    UNLOADING = "UNLOADING"
    LOW_MEMORY = "LOW_MEMORY"
    FAILED = "FAILED"


class QueueBusyError(RuntimeError):
    """Raised when the bounded inference queue is full, user already has a queued job, or wait times out."""


class SharedRuntimeManager:
    def __init__(self) -> None:
        self._adapter: LLMAdapter | None = None
        self._init_lock = threading.Lock()
        self._workload_lock = asyncio.Lock()
        self._queue_lock = threading.Lock()
        self._active_users: set[tuple[str, str]] = set()
        self._queue_depth: int = 0
        self._reaper_task: asyncio.Task[None] | None = None
        self._state: RuntimeState = RuntimeState.IDLE

    @property
    def state(self) -> RuntimeState:
        return self._state

    def mark_low_memory(self) -> None:
        self._state = RuntimeState.LOW_MEMORY

    def mark_failed(self) -> None:
        self._state = RuntimeState.FAILED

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
        poll_s = min(10, max(5, IDLE_UNLOAD_SECONDS // 4))
        while True:
            await asyncio.sleep(poll_s)
            adapter = self._adapter
            if adapter is None or self._workload_lock.locked():
                continue
            if isinstance(adapter, LlamaCppAdapter) and adapter.is_loaded:
                if time.monotonic() - adapter.last_used >= IDLE_UNLOAD_SECONDS:
                    self._state = RuntimeState.UNLOADING
                    await adapter.unload_model()
                    self._state = RuntimeState.IDLE

    async def acquire_llm_slot(
        self,
        institution_id: str | None = None,
        user_id: str | None = None,
        timeout_s: float = QUEUE_TIMEOUT_SECONDS,
    ) -> None:
        """Bounded, per-user-capped FIFO waiting queue before loading/running the LLM.
        Never blocks lightweight deterministic Level 0 requests.
        """
        user_key = (institution_id, user_id) if institution_id and user_id else None
        with self._queue_lock:
            if user_key and user_key in self._active_users:
                raise QueueBusyError("You already have an AI request in progress. Please wait for it to finish.")
            if self._queue_depth >= MAX_QUEUE_DEPTH:
                raise QueueBusyError("Attainly AI is currently busy. Please try again in a few seconds.")
            self._queue_depth += 1
            if user_key:
                self._active_users.add(user_key)

        acquired = False
        try:
            await asyncio.wait_for(self._workload_lock.acquire(), timeout=timeout_s)
            acquired = True
            try:
                from ..model_manager import model_manager as ocr_manager

                if ocr_manager.is_loaded and not ocr_manager.is_busy:
                    ocr_manager.unload()
            except Exception:
                pass
            self._state = RuntimeState.BUSY
        except asyncio.TimeoutError as exc:
            raise QueueBusyError("AI queue wait timed out. Please try again shortly.") from exc
        finally:
            with self._queue_lock:
                self._queue_depth = max(0, self._queue_depth - 1)
                if not acquired and user_key:
                    self._active_users.discard(user_key)

    def release_llm_slot(
        self, institution_id: str | None = None, user_id: str | None = None
    ) -> None:
        if institution_id and user_id:
            with self._queue_lock:
                self._active_users.discard((institution_id, user_id))
        if self._workload_lock.locked():
            self._workload_lock.release()
        if self._state == RuntimeState.BUSY:
            loaded = isinstance(self._adapter, LlamaCppAdapter) and self._adapter.is_loaded
            self._state = RuntimeState.READY if loaded else RuntimeState.IDLE

    async def unload_llm_if_idle(self) -> None:
        if self._adapter is not None and not self._workload_lock.locked():
            self._state = RuntimeState.UNLOADING
            await self._adapter.unload_model()
            self._state = RuntimeState.IDLE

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
        with self._queue_lock:
            qd = self._queue_depth
        return {
            **health,
            "state": self._state.value,
            "busy": self._workload_lock.locked(),
            "queue_depth": qd,
            "max_queue_depth": MAX_QUEUE_DEPTH,
            "queue_timeout_seconds": QUEUE_TIMEOUT_SECONDS,
            "idle_unload_seconds": IDLE_UNLOAD_SECONDS,
            "metrics": adapter.get_metrics(),
        }


runtime_manager = SharedRuntimeManager()
