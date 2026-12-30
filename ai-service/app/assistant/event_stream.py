"""AG-UI compatible Server-Sent Events (SSE) formatter.

Uses standard AG-UI lifecycle event names:
- RUN_STARTED / RUN_FINISHED / RUN_ERROR
- TEXT_MESSAGE_START / TEXT_MESSAGE_CONTENT / TEXT_MESSAGE_END
- TOOL_CALL_START / TOOL_CALL_ARGS / TOOL_CALL_END / TOOL_CALL_RESULT
- STATE_SNAPSHOT / STATE_DELTA
- CUSTOM (structured UI components & operational progress)

Never emits private model reasoning, system prompts, or credentials.
"""

from __future__ import annotations

import json
import time
import uuid
from typing import Any


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def format_ag_ui_event(event_type: str, payload: dict[str, Any]) -> str:
    body = {
        "type": event_type,
        "timestamp": int(time.time() * 1000),
        **payload,
    }
    return f"data: {json.dumps(body, ensure_ascii=False)}\n\n"
