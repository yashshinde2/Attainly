"""Abstract base interface for plug-and-play LLM adapters."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class ModelCapabilities:
    streaming: bool = True
    structured_json: bool = True
    tool_calling: bool = True
    reasoning_toggle: bool = False
    multimodal: bool = False
    max_context_size: int = 4096


@dataclass(frozen=True)
class ModelProfile:
    id: str
    display_name: str
    provider: str  # e.g. "llamacpp"
    filename: str
    context_size: int = 4096
    default_threads: int = 4
    chat_template: str | None = None
    reasoning_mode: str = "off"  # "off" | "on" | "auto"
    tool_calling_mode: str = "native"  # "native" | "prompt" | "none"
    json_schema_supported: bool = True
    stop_tokens: tuple[str, ...] = ()
    default_max_tokens: int = 512
    max_allowed_tokens: int = 2048
    default_temperature: float = 0.2
    multimodal: bool = False
    enabled_in_registry: bool = False
    license: str = "unknown"
    capabilities: ModelCapabilities = field(default_factory=ModelCapabilities)


@dataclass
class GenerateRequest:
    messages: list[dict[str, Any]]
    max_tokens: int = 512
    temperature: float = 0.2
    top_p: float = 0.9
    stop: list[str] | None = None
    json_schema: dict[str, Any] | None = None
    tools: list[dict[str, Any]] | None = None
    tool_choice: str | dict[str, Any] | None = None
    reasoning: str | None = None


@dataclass
class GenerateResponse:
    content: str
    finish_reason: str
    model: str
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_ms: int = 0
    ttft_ms: int | None = None
    tokens_per_sec: float | None = None
    raw_reasoning: str | None = None


class LLMAdapter(ABC):
    """Common interface implemented by every local/remote LLM runtime adapter."""

    @abstractmethod
    def get_profile(self) -> ModelProfile: ...

    @abstractmethod
    def get_capabilities(self) -> ModelCapabilities: ...

    @abstractmethod
    async def load_model(self) -> dict[str, Any]: ...

    @abstractmethod
    async def unload_model(self) -> dict[str, Any]: ...

    @abstractmethod
    async def health(self) -> dict[str, Any]: ...

    @abstractmethod
    async def readiness(self) -> dict[str, Any]: ...

    @abstractmethod
    async def generate(self, req: GenerateRequest) -> GenerateResponse: ...

    @abstractmethod
    async def stream(self, req: GenerateRequest) -> AsyncIterator[dict[str, Any]]: ...

    @abstractmethod
    async def generate_structured(self, req: GenerateRequest) -> GenerateResponse: ...

    @abstractmethod
    async def invoke_tools(self, req: GenerateRequest) -> GenerateResponse: ...

    @abstractmethod
    async def cancel(self) -> None: ...

    @abstractmethod
    def get_metrics(self) -> dict[str, Any]: ...
