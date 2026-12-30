"""Authenticated internal routes for the plug-and-play Attainly LLM assistant."""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse

from .. import config
from ..assistant.schemas import (
    AssistantChatRequest,
    AssistantChatResponse,
    AssistantStructuredRequest,
)
from ..assistant.service import assistant_service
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
