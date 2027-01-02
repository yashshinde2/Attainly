"""Privacy-safe assistant metrics & process-local rate/concurrency guardrails.

Never logs or stores raw conversations, prompts, credentials, certificates,
OCR text, or private document paths. Process-local only; distributed rate
limiting requires shared infrastructure (e.g. Redis) in multi-instance prod.
"""

from __future__ import annotations

import os
import threading
import time
from collections import defaultdict, deque
from typing import Any

import psutil

RATE_LIMIT_PER_MIN = max(1, int(os.environ.get("ATTAINLY_LLM_RATE_LIMIT_PER_MIN", "20")))
MAX_CONCURRENT_STREAMS_PER_USER = max(1, int(os.environ.get("ATTAINLY_LLM_MAX_STREAMS_PER_USER", "1")))
MAX_PENDING_APPROVALS_PER_USER = max(1, int(os.environ.get("ATTAINLY_LLM_MAX_PENDING_APPROVALS", "10")))


class InferenceMetrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.total_requests: int = 0
        self.bypassed_llm: int = 0
        self.invoked_llm: int = 0
        self.domain_refusals: int = 0
        self.auth_denials: int = 0
        self.clarifications: int = 0
        self.cancelled_requests: int = 0
        self.low_memory_refusals: int = 0
        self.rate_limit_rejections: int = 0
        self.queue_rejections: int = 0
        self.tool_invocations: dict[str, int] = defaultdict(int)
        self.latencies_ms: deque[int] = deque(maxlen=200)
        self._user_timestamps: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._active_streams: dict[tuple[str, str], int] = defaultdict(int)

    def check_rate_limit(self, institution_id: str, user_id: str) -> tuple[bool, int]:
        """Returns (allowed, retry_after_seconds)."""
        now = time.monotonic()
        window = 60.0
        key = (institution_id, user_id)
        with self._lock:
            dq = self._user_timestamps[key]
            while dq and now - dq[0] > window:
                dq.popleft()
            if len(dq) >= RATE_LIMIT_PER_MIN:
                self.rate_limit_rejections += 1
                retry_after = max(1, int(window - (now - dq[0])))
                return False, retry_after
            dq.append(now)
            return True, 0

    def try_acquire_stream(self, institution_id: str, user_id: str) -> bool:
        key = (institution_id, user_id)
        with self._lock:
            if self._active_streams[key] >= MAX_CONCURRENT_STREAMS_PER_USER:
                self.queue_rejections += 1
                return False
            self._active_streams[key] += 1
            return True

    def release_stream(self, institution_id: str, user_id: str) -> None:
        key = (institution_id, user_id)
        with self._lock:
            if self._active_streams[key] > 0:
                self._active_streams[key] -= 1
            if self._active_streams[key] == 0:
                self._active_streams.pop(key, None)

    def record_request(
        self,
        *,
        used_llm: bool,
        total_ms: int,
        tool: str | None = None,
        domain_refusal: bool = False,
        auth_denial: bool = False,
        clarification: bool = False,
    ) -> None:
        with self._lock:
            self.total_requests += 1
            if used_llm:
                self.invoked_llm += 1
            else:
                self.bypassed_llm += 1
            if tool:
                self.tool_invocations[tool] += 1
            if domain_refusal:
                self.domain_refusals += 1
            if auth_denial:
                self.auth_denials += 1
            if clarification:
                self.clarifications += 1
            self.latencies_ms.append(total_ms)

    def record_low_memory(self) -> None:
        with self._lock:
            self.low_memory_refusals += 1

    def record_cancelled(self) -> None:
        with self._lock:
            self.cancelled_requests += 1

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            total = self.total_requests
            bypass_pct = round(self.bypassed_llm / total * 100, 1) if total > 0 else 0.0
            rss_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024), 1)
            return {
                "scope": "process_local",
                "total_requests": total,
                "bypassed_llm": self.bypassed_llm,
                "invoked_llm": self.invoked_llm,
                "inference_bypass_pct": bypass_pct,
                "domain_refusals": self.domain_refusals,
                "auth_denials": self.auth_denials,
                "clarifications": self.clarifications,
                "cancelled_requests": self.cancelled_requests,
                "low_memory_refusals": self.low_memory_refusals,
                "rate_limit_rejections": self.rate_limit_rejections,
                "queue_rejections": self.queue_rejections,
                "tool_invocations": dict(self.tool_invocations),
                "process_rss_mb": rss_mb,
                "limits": {
                    "rate_limit_per_min": RATE_LIMIT_PER_MIN,
                    "max_concurrent_streams_per_user": MAX_CONCURRENT_STREAMS_PER_USER,
                    "max_pending_approvals_per_user": MAX_PENDING_APPROVALS_PER_USER,
                },
            }


metrics = InferenceMetrics()
