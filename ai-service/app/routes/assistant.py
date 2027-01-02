"""Authenticated internal routes for the plug-and-play Attainly LLM assistant."""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse

from .. import config
from ..assistant.decision_schemas import (
    ApprovalActionRequest,
    OrchestrateRequest,
    OrchestrateResponse,
)
from ..assistant.inference_metrics import metrics
from ..assistant.orchestrator import orchestrator
from ..assistant.schemas import (
    AssistantChatRequest,
    AssistantChatResponse,
    AssistantStructuredRequest,
)
from ..assistant.service import assistant_service
from ..assistant.tool_registry import TOOLS
from ..llm.model_registry import list_public_profiles
from ..llm.runtime_manager import runtime_manager

router = APIRouter(prefix="/assistant", tags=["assistant"])


def verify_service_token(authorization: str | None = Header(default=None)) -> None:
    if not config.SERVICE_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="ATTAINLY_AI_SERVICE_TOKEN is not configured on the AI service.",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token.")
    provided = authorization.removeprefix("Bearer ").strip()
    if not hmac.compare_digest(provided, config.SERVICE_TOKEN):
        raise HTTPException(status_code=403, detail="Invalid bearer token.")


@router.get("/health", dependencies=[Depends(verify_service_token)])
async def assistant_health() -> dict:
    return await runtime_manager.status()


@router.get("/ready", dependencies=[Depends(verify_service_token)])
async def assistant_ready() -> dict:
    adapter = runtime_manager.get_adapter()
    return await adapter.readiness()


@router.get("/models", dependencies=[Depends(verify_service_token)])
async def assistant_models() -> dict:
    return {"models": list_public_profiles()}


@router.post("/chat", response_model=AssistantChatResponse, dependencies=[Depends(verify_service_token)])
async def assistant_chat(req: AssistantChatRequest) -> AssistantChatResponse:
    try:
        return await assistant_service.chat(req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MemoryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Assistant inference failed.")


@router.post("/stream", dependencies=[Depends(verify_service_token)])
async def assistant_stream(req: AssistantChatRequest) -> StreamingResponse:
    return StreamingResponse(
        assistant_service.stream(req),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post(
    "/structured",
    response_model=AssistantChatResponse,
    dependencies=[Depends(verify_service_token)],
)
async def assistant_structured(req: AssistantStructuredRequest) -> AssistantChatResponse:
    try:
        return await assistant_service.structured(req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MemoryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Structured assistant inference failed.")


@router.get("/metrics", dependencies=[Depends(verify_service_token)])
async def assistant_metrics() -> dict:
    """Privacy-safe process-local operational metrics (never contains user content)."""
    return metrics.snapshot()


@router.get("/tools", dependencies=[Depends(verify_service_token)])
async def assistant_tools() -> dict:
    """MCP-compatible capability catalog (public-safe metadata only)."""
    return {
        "tools": [
            {
                "name": t.name,
                "description": t.description,
                "scope": t.scope,
                "access": t.access,
                "requires_confirmation": t.requires_confirmation,
                "allowed_roles": sorted(t.allowed_roles),
                "output_type": t.output_type,
                "mapped_service": t.mapped_service,
                "input_schema": t.input_schema,
            }
            for t in TOOLS.values()
        ]
    }


@router.post("/orchestrate", response_model=OrchestrateResponse, dependencies=[Depends(verify_service_token)])
async def assistant_orchestrate(req: OrchestrateRequest) -> OrchestrateResponse:
    try:
        return await orchestrator.orchestrate(req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MemoryError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Orchestration failed.")


@router.post("/orchestrate/stream", dependencies=[Depends(verify_service_token)])
async def assistant_orchestrate_stream(req: OrchestrateRequest) -> StreamingResponse:
    return StreamingResponse(
        orchestrator.orchestrate_stream(req),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/approvals/resolve", dependencies=[Depends(verify_service_token)])
async def assistant_resolve_approval(req: ApprovalActionRequest) -> dict:
    try:
        return orchestrator.resolve_approval(req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
