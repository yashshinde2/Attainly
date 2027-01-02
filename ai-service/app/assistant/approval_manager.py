"""Human-in-the-loop approval state machine for write/consequential actions.

Every approval record is strictly bound to:
- authenticated user_id
- institution_id
- conversation_id
- exact tool name
- SHA-256 digest of canonicalized validated arguments
- expiration timestamp
- unique action_id

Model output can NEVER confirm an approval. Replay and duplicate execution are blocked.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

ApprovalStatus = Literal[
    "PROPOSED",
    "AWAITING_CONFIRMATION",
    "CONFIRMED",
    "REJECTED",
    "EXPIRED",
    "EXECUTED",
    "FAILED",
]

APPROVAL_TTL_SECONDS = 10 * 60  # 10 minutes
MAX_PENDING_APPROVALS_PER_USER = 10


def canonical_args_digest(tool: str, arguments: dict[str, Any]) -> str:
    payload = json.dumps({"tool": tool, "arguments": arguments}, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@dataclass
class ApprovalRecord:
    action_id: str
    user_id: str
    institution_id: str
    conversation_id: str
    tool: str
    title: str
    summary: str
    arguments: dict[str, Any]
    arguments_digest: str
    status: ApprovalStatus
    created_at_mono: float
    expires_at_mono: float
    expires_at_iso: str

    def is_expired(self) -> bool:
        return time.monotonic() > self.expires_at_mono

    def to_card(self) -> dict[str, Any]:
        status = "EXPIRED" if self.status == "AWAITING_CONFIRMATION" and self.is_expired() else self.status
        return {
            "type": "approval_card",
            "action_id": self.action_id,
            "tool": self.tool,
            "title": self.title,
            "summary": self.summary,
            "arguments": self.arguments,
            "arguments_digest": self.arguments_digest,
            "status": status,
            "expires_at": self.expires_at_iso,
            "synthetic": True,
        }


class ApprovalManager:
    def __init__(self, ttl_seconds: int = APPROVAL_TTL_SECONDS) -> None:
        self._lock = threading.Lock()
        self._ttl = ttl_seconds
        self._records: dict[str, ApprovalRecord] = {}

    def propose(
        self,
        *,
        user_id: str,
        institution_id: str,
        conversation_id: str,
        tool: str,
        title: str,
        summary: str,
        arguments: dict[str, Any],
    ) -> ApprovalRecord:
        action_id = f"apr_{uuid.uuid4().hex[:16]}"
        now_mono = time.monotonic()
        expires_mono = now_mono + self._ttl
        expires_iso = datetime.fromtimestamp(time.time() + self._ttl, tz=timezone.utc).isoformat()
        record = ApprovalRecord(
            action_id=action_id,
            user_id=user_id,
            institution_id=institution_id,
            conversation_id=conversation_id,
            tool=tool,
            title=title,
            summary=summary,
            arguments=dict(arguments),
            arguments_digest=canonical_args_digest(tool, arguments),
            status="AWAITING_CONFIRMATION",
            created_at_mono=now_mono,
            expires_at_mono=expires_mono,
            expires_at_iso=expires_iso,
        )
        with self._lock:
            # Evict expired records first, then enforce per-user pending cap
            for k, v in list(self._records.items()):
                if v.status == "AWAITING_CONFIRMATION" and v.is_expired():
                    v.status = "EXPIRED"
            pending = sum(
                1
                for v in self._records.values()
                if v.user_id == user_id
                and v.institution_id == institution_id
                and v.status == "AWAITING_CONFIRMATION"
            )
            if pending >= MAX_PENDING_APPROVALS_PER_USER:
                raise RuntimeError("Too many pending approval requests. Confirm or cancel existing ones first.")
            self._records[action_id] = record
        return record

    def transition(
        self,
        *,
        action_id: str,
        user_id: str,
        institution_id: str,
        conversation_id: str,
        decision: Literal["confirm", "reject"],
        provided_digest: str | None = None,
    ) -> tuple[ApprovalRecord, str | None]:
        with self._lock:
            rec = self._records.get(action_id)
            if rec is None:
                raise KeyError("Approval request not found.")
            if (
                rec.user_id != user_id
                or rec.institution_id != institution_id
                or rec.conversation_id != conversation_id
            ):
                raise PermissionError("Approval does not belong to this principal or conversation.")
            if rec.status == "EXECUTED":
                return rec, "DUPLICATE_EXECUTION"
            if rec.status == "REJECTED":
                return rec, "ALREADY_REJECTED"
            if rec.status != "AWAITING_CONFIRMATION":
                return rec, f"INVALID_STATE:{rec.status}"
            if rec.is_expired():
                rec.status = "EXPIRED"
                return rec, "EXPIRED"
            if provided_digest and provided_digest != rec.arguments_digest:
                rec.status = "REJECTED"
                return rec, "ARGUMENTS_CHANGED"

            if decision == "reject":
                rec.status = "REJECTED"
                return rec, None
            rec.status = "CONFIRMED"
            return rec, None

    def mark_executed(self, action_id: str, success: bool) -> ApprovalRecord:
        with self._lock:
            rec = self._records[action_id]
            rec.status = "EXECUTED" if success else "FAILED"
            return rec


approval_manager = ApprovalManager()
