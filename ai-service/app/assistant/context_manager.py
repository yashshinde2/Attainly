"""Bounded, principal-isolated in-memory conversation state manager.

No database migrations required. Every conversation is strictly keyed by
(institution_id, user_id, conversation_id) to guarantee zero cross-user or
cross-institution context leakage.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any

MAX_CONVERSATIONS = 200
MAX_CONVERSATIONS_PER_USER = 10
MAX_RECENT_MESSAGES = 6
CONVERSATION_TTL_SECONDS = 30 * 60  # 30 minutes


@dataclass
class ConversationState:
    conversation_id: str
    institution_id: str
    user_id: str
    subject: str | None = None
    active_filters: dict[str, Any] = field(default_factory=dict)
    previous_tool: str | None = None
    previous_result_ref: str | None = None
    pending_clarification: str | None = None
    pending_approval_id: str | None = None
    recent_messages: list[dict[str, str]] = field(default_factory=list)
    updated_at: float = field(default_factory=time.monotonic)

    def add_message(self, role: str, content: str) -> None:
        self.recent_messages.append({"role": role, "content": content[:600]})
        if len(self.recent_messages) > MAX_RECENT_MESSAGES:
            self.recent_messages = self.recent_messages[-MAX_RECENT_MESSAGES:]
        self.updated_at = time.monotonic()

    def clear_filters(self) -> None:
        self.active_filters.clear()
        self.updated_at = time.monotonic()

    def reset(self) -> None:
        self.subject = None
        self.active_filters.clear()
        self.previous_tool = None
        self.previous_result_ref = None
        self.pending_clarification = None
        self.pending_approval_id = None
        self.recent_messages.clear()
        self.updated_at = time.monotonic()

    def snapshot(self) -> dict[str, Any]:
        return {
            "conversation_id": self.conversation_id,
            "subject": self.subject,
            "active_filters": dict(self.active_filters),
            "previous_tool": self.previous_tool,
            "previous_result_ref": self.previous_result_ref,
            "pending_clarification": self.pending_clarification,
            "pending_approval_id": self.pending_approval_id,
            "message_count": len(self.recent_messages),
        }


class ConversationContextManager:
    def __init__(self, ttl_seconds: int = CONVERSATION_TTL_SECONDS) -> None:
        self._lock = threading.Lock()
        self._ttl = ttl_seconds
        self._store: dict[tuple[str, str, str, str], ConversationState] = {}

    def _evict_expired_locked(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._store.items() if now - v.updated_at > self._ttl]
        for k in expired:
            del self._store[k]
        if len(self._store) > MAX_CONVERSATIONS:
            oldest = sorted(self._store.items(), key=lambda kv: kv[1].updated_at)
            for k, _ in oldest[: len(self._store) - MAX_CONVERSATIONS]:
                del self._store[k]

    def get_or_create(
        self,
        institution_id: str,
        user_id: str,
        conversation_id: str,
        role_key: str = "STUDENT",
    ) -> ConversationState:
        with self._lock:
            self._evict_expired_locked()
            key = (institution_id, user_id, role_key, conversation_id)
            state = self._store.get(key)
            if state is None:
                # Cap conversations per user+institution+role
                user_keys = [k for k in self._store if k[0] == institution_id and k[1] == user_id and k[2] == role_key]
                if len(user_keys) >= MAX_CONVERSATIONS_PER_USER:
                    oldest_key = min(user_keys, key=lambda k: self._store[k].updated_at)
                    del self._store[oldest_key]
                state = ConversationState(
                    conversation_id=conversation_id,
                    institution_id=institution_id,
                    user_id=user_id,
                )
                self._store[key] = state
            else:
                state.updated_at = time.monotonic()
            return state

    def delete(
        self, institution_id: str, user_id: str, conversation_id: str, role_key: str = "STUDENT"
    ) -> None:
        with self._lock:
            self._store.pop((institution_id, user_id, role_key, conversation_id), None)


context_manager = ConversationContextManager()
