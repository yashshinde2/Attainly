"""Assistant orchestration service using the plug-and-play LLMAdapter."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator

from ..llm.base import GenerateRequest
from ..llm.runtime_manager import runtime_manager
from .schemas import AssistantChatRequest, AssistantChatResponse, AssistantStructuredRequest


class AssistantService:
    async def chat(self, req: AssistantChatRequest) -> AssistantChatResponse:
        runtime_manager.start_reaper()
        await runtime_manager.acquire_llm_slot()
        try:
            adapter = runtime_manager.get_adapter()
            gen_req = GenerateRequest(
                messages=[m.model_dump(exclude_none=True) for m in req.messages],
                max_tokens=req.max_tokens,
                temperature=req.temperature,
                top_p=req.top_p,
                stop=req.stop,
                tools=req.tools,
                tool_choice=req.tool_choice,
            )
            res = await adapter.generate(gen_req)
            return AssistantChatResponse(
                content=res.content,
                finish_reason=res.finish_reason,
                model=res.model,
                tool_calls=res.tool_calls,
                prompt_tokens=res.prompt_tokens,
                completion_tokens=res.completion_tokens,
                total_ms=res.total_ms,
                tokens_per_sec=res.tokens_per_sec,
            )
        finally:
            runtime_manager.release_llm_slot()

    async def stream(self, req: AssistantChatRequest) -> AsyncIterator[str]:
        runtime_manager.start_reaper()
        await runtime_manager.acquire_llm_slot()
        try:
            adapter = runtime_manager.get_adapter()
            gen_req = GenerateRequest(
                messages=[m.model_dump(exclude_none=True) for m in req.messages],
                max_tokens=req.max_tokens,
                temperature=req.temperature,
                top_p=req.top_p,
                stop=req.stop,
                tools=req.tools,
                tool_choice=req.tool_choice,
            )
            async for event in adapter.stream(gen_req):
                yield f"data: {json.dumps(event)}\n\n"
        finally:
            runtime_manager.release_llm_slot()

    async def structured(self, req: AssistantStructuredRequest) -> AssistantChatResponse:
        runtime_manager.start_reaper()
        await runtime_manager.acquire_llm_slot()
        try:
            adapter = runtime_manager.get_adapter()
            gen_req = GenerateRequest(
                messages=[m.model_dump(exclude_none=True) for m in req.messages],
                max_tokens=req.max_tokens,
                temperature=req.temperature,
                json_schema=req.json_schema,
            )
            res = await adapter.generate_structured(gen_req)
            return AssistantChatResponse(
                content=res.content,
                finish_reason=res.finish_reason,
                model=res.model,
                tool_calls=res.tool_calls,
                prompt_tokens=res.prompt_tokens,
                completion_tokens=res.completion_tokens,
                total_ms=res.total_ms,
                tokens_per_sec=res.tokens_per_sec,
            )
        finally:
            runtime_manager.release_llm_slot()


assistant_service = AssistantService()
