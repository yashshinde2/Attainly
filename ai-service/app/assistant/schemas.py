"""Typed Pydantic schemas for internal Attainly assistant endpoints."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = Field(max_length=24_000)
    name: str | None = None
    tool_call_id: str | None = None


class AssistantChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    max_tokens: int = Field(default=512, ge=1, le=2048)
    temperature: float = Field(default=0.2, ge=0.0, le=1.5)
    top_p: float = Field(default=0.9, ge=0.05, le=1.0)
    stop: list[str] | None = Field(default=None, max_length=8)
    tools: list[dict[str, Any]] | None = None
    tool_choice: str | dict[str, Any] | None = None


class AssistantStructuredRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    json_schema: dict[str, Any]
    max_tokens: int = Field(default=512, ge=1, le=2048)
    temperature: float = Field(default=0.0, ge=0.0, le=1.0)


class AssistantChatResponse(BaseModel):
    content: str
    finish_reason: str
    model: str
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_ms: int = 0
    tokens_per_sec: float | None = None
