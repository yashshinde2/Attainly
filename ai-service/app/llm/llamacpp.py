"""llama.cpp server adapter implementing the model-independent LLMAdapter interface.

Spawns `llama-server` lazily on 127.0.0.1:8020 with Bearer API-key authentication,
single inference slot (`-np 1`), configurable threads/context, and `--reasoning off`
when supported by the installed llama.cpp build.
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import subprocess
import time
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import psutil

from .base import GenerateRequest, GenerateResponse, LLMAdapter, ModelCapabilities, ModelProfile
from .model_registry import resolve_model_path

DEFAULT_LLAMA_SERVER_BIN = Path(
    os.environ.get(
        "ATTAINLY_LLAMA_SERVER_BIN",
        r"D:\Attainly-AI\assistant\runtime\b13837\llama-server.exe",
    )
)
DEFAULT_LLM_HOST = os.environ.get("ATTAINLY_LLM_HOST", "127.0.0.1")
DEFAULT_LLM_PORT = int(os.environ.get("ATTAINLY_LLM_PORT", "8020"))
DEFAULT_LLM_BASE_URL = os.environ.get(
    "ATTAINLY_LLM_BASE_URL", f"http://{DEFAULT_LLM_HOST}:{DEFAULT_LLM_PORT}"
).rstrip("/")


class LlamaCppAdapter(LLMAdapter):
    def __init__(self, profile: ModelProfile, api_key: str | None = None) -> None:
        self._profile = profile
        self._api_key = (
            api_key
            or os.environ.get("ATTAINLY_LLM_API_KEY", "").strip()
            or secrets.token_hex(24)
        )
        self._proc: subprocess.Popen[Any] | None = None
        self._lock = asyncio.Lock()
        self._active_request_cancel = asyncio.Event()
        self._last_used: float = 0.0
        self._load_ms: int = 0
        self._request_count: int = 0
        self._last_metrics: dict[str, Any] = {}
        self._client = httpx.AsyncClient(
            base_url=DEFAULT_LLM_BASE_URL,
            timeout=httpx.Timeout(connect=10.0, read=180.0, write=30.0, pool=10.0),
        )

    def get_profile(self) -> ModelProfile:
        return self._profile

    def get_capabilities(self) -> ModelCapabilities:
        return self._profile.capabilities

    @property
    def is_loaded(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    @property
    def last_used(self) -> float:
        return self._last_used

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

    def _binary_exists(self) -> bool:
        return DEFAULT_LLAMA_SERVER_BIN.exists()

    def _model_exists(self) -> bool:
        return resolve_model_path(self._profile).exists()

    def _process_rss_mb(self) -> float:
        if not self.is_loaded or self._proc is None:
            return 0.0
        try:
            return round(psutil.Process(self._proc.pid).memory_info().rss / (1024 * 1024), 1)
        except Exception:
            return 0.0

    async def load_model(self) -> dict[str, Any]:
        async with self._lock:
            if self.is_loaded:
                self._last_used = time.monotonic()
                return {"status": "already_loaded", "load_ms": self._load_ms}

            if not self._binary_exists():
                raise FileNotFoundError("llama-server executable is not installed.")
            model_path = resolve_model_path(self._profile)
            if not model_path.exists():
                raise FileNotFoundError(f"Model file for profile '{self._profile.id}' is not installed.")

            # Guard against insufficient available RAM (< 2.2 GB free for Q4_K_M + KV headroom)
            avail_gb = psutil.virtual_memory().available / (1024**3)
            if avail_gb < 2.2:
                self._last_metrics = {
                    **self._last_metrics,
                    "low_memory_free_gb": round(avail_gb, 2),
                }
                raise MemoryError(
                    "Advanced AI is temporarily unavailable. You can still view your records and use standard assistant features."
                )

            cmd = [
                str(DEFAULT_LLAMA_SERVER_BIN),
                "--model",
                str(model_path),
                "--host",
                DEFAULT_LLM_HOST,
                "--port",
                str(DEFAULT_LLM_PORT),
                "--ctx-size",
                str(self._profile.context_size),
                "--threads",
                str(self._profile.default_threads),
                "--parallel",
                "1",
                "--api-key",
                self._api_key,
                "--no-webui",
                "--metrics",
            ]
            if self._profile.capabilities.reasoning_toggle and self._profile.reasoning_mode in ("off", "on", "auto"):
                cmd.extend(["--reasoning", self._profile.reasoning_mode])
            if self._profile.chat_template:
                cmd.extend(["--chat-template", self._profile.chat_template])

            t0 = time.perf_counter()
            creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            self._proc = subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
            )

            # Wait up to 60s for /health == 200
            deadline = time.monotonic() + 60.0
            ready = False
            while time.monotonic() < deadline:
                if self._proc.poll() is not None:
                    code = self._proc.returncode
                    self._proc = None
                    raise RuntimeError(f"llama-server exited unexpectedly during startup (code={code}).")
                try:
                    resp = await self._client.get("/health", headers=self._auth_headers(), timeout=2.0)
                    if resp.status_code == 200:
                        ready = True
                        break
                except Exception:
                    pass
                await asyncio.sleep(0.4)

            if not ready:
                await self._terminate_proc()
                raise TimeoutError("Timed out waiting for llama-server to become ready.")

            self._load_ms = round((time.perf_counter() - t0) * 1000)
            self._last_used = time.monotonic()
            return {"status": "loaded", "load_ms": self._load_ms, "rss_mb": self._process_rss_mb()}

    async def _terminate_proc(self) -> None:
        if self._proc is None:
            return
        proc = self._proc
        self._proc = None
        if proc.poll() is None:
            try:
                proc.terminate()
                for _ in range(20):
                    if proc.poll() is not None:
                        break
                    await asyncio.sleep(0.15)
                if proc.poll() is None:
                    proc.kill()
            except Exception:
                pass

    async def unload_model(self) -> dict[str, Any]:
        async with self._lock:
            was_loaded = self.is_loaded
            await self._terminate_proc()
            return {"status": "unloaded" if was_loaded else "already_unloaded"}

    async def health(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "provider": self._profile.provider,
            "model": self._profile.id,
            "loaded": self.is_loaded,
            "runtime_installed": self._binary_exists(),
            "model_installed": self._model_exists(),
            "rss_mb": self._process_rss_mb(),
            "available_ram_gb": round(psutil.virtual_memory().available / (1024**3), 2),
        }

    async def readiness(self) -> dict[str, Any]:
        ready = self._binary_exists() and self._model_exists()
        return {
            "ready": ready,
            "model": self._profile.id,
            "provider": self._profile.provider,
            "loaded": self.is_loaded,
            "runtime_installed": self._binary_exists(),
            "model_installed": self._model_exists(),
        }

    def _build_payload(self, req: GenerateRequest, stream: bool = False) -> dict[str, Any]:
        max_tokens = max(1, min(req.max_tokens, self._profile.max_allowed_tokens))
        payload: dict[str, Any] = {
            "model": self._profile.id,
            "messages": req.messages,
            "max_tokens": max_tokens,
            "temperature": req.temperature,
            "top_p": req.top_p,
            "stream": stream,
        }
        stops = list(req.stop or []) or list(self._profile.stop_tokens)
        if stops:
            payload["stop"] = stops
        if req.json_schema is not None:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": "response",
                    "schema": req.json_schema,
                    "strict": True,
                },
            }
        if req.tools:
            payload["tools"] = req.tools
            if req.tool_choice is not None:
                payload["tool_choice"] = req.tool_choice
        return payload

    async def generate(self, req: GenerateRequest) -> GenerateResponse:
        await self.load_model()
        t0 = time.perf_counter()
        payload = self._build_payload(req, stream=False)
        resp = await self._client.post(
            "/v1/chat/completions",
            headers=self._auth_headers(),
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()
        total_ms = round((time.perf_counter() - t0) * 1000)
        self._last_used = time.monotonic()
        self._request_count += 1

        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        usage = data.get("usage") or {}
        timings = data.get("timings") or {}
        comp_tokens = int(usage.get("completion_tokens") or timings.get("predicted_n") or 0)
        tps = timings.get("predicted_per_second")
        if tps is None and total_ms > 0 and comp_tokens > 0:
            tps = round(comp_tokens / (total_ms / 1000.0), 2)

        result = GenerateResponse(
            content=str(message.get("content") or ""),
            finish_reason=str(choice.get("finish_reason") or "stop"),
            model=self._profile.id,
            tool_calls=list(message.get("tool_calls") or []),
            prompt_tokens=int(usage.get("prompt_tokens") or timings.get("prompt_n") or 0),
            completion_tokens=comp_tokens,
            total_ms=total_ms,
            tokens_per_sec=round(float(tps), 2) if tps is not None else None,
            raw_reasoning=message.get("reasoning_content"),
        )
        self._last_metrics = {
            "load_ms": self._load_ms,
            "total_ms": total_ms,
            "prompt_tokens": result.prompt_tokens,
            "completion_tokens": result.completion_tokens,
            "tokens_per_sec": result.tokens_per_sec,
            "rss_mb": self._process_rss_mb(),
        }
        return result

    async def stream(self, req: GenerateRequest) -> AsyncIterator[dict[str, Any]]:
        await self.load_model()
        self._active_request_cancel.clear()
        payload = self._build_payload(req, stream=True)
        t0 = time.perf_counter()
        ttft_ms: int | None = None
        async with self._client.stream(
            "POST",
            "/v1/chat/completions",
            headers=self._auth_headers(),
            json=payload,
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if self._active_request_cancel.is_set():
                    yield {"type": "cancelled"}
                    return
                if not line or not line.startswith("data:"):
                    continue
                body = line[5:].strip()
                if body == "[DONE]":
                    self._last_used = time.monotonic()
                    self._request_count += 1
                    yield {
                        "type": "done",
                        "total_ms": round((time.perf_counter() - t0) * 1000),
                        "ttft_ms": ttft_ms,
                    }
                    return
                try:
                    chunk = json.loads(body)
                except json.JSONDecodeError:
                    continue
                choice = (chunk.get("choices") or [{}])[0]
                delta = choice.get("delta") or {}
                content = delta.get("content")
                if content:
                    if ttft_ms is None:
                        ttft_ms = round((time.perf_counter() - t0) * 1000)
                    yield {"type": "delta", "content": content, "ttft_ms": ttft_ms}
                if delta.get("tool_calls"):
                    yield {"type": "tool_calls", "tool_calls": delta["tool_calls"]}

    async def generate_structured(self, req: GenerateRequest) -> GenerateResponse:
        if req.json_schema is None:
            raise ValueError("generate_structured requires json_schema.")
        return await self.generate(req)

    async def invoke_tools(self, req: GenerateRequest) -> GenerateResponse:
        if not req.tools:
            raise ValueError("invoke_tools requires tools.")
        return await self.generate(req)

    async def cancel(self) -> None:
        self._active_request_cancel.set()

    def get_metrics(self) -> dict[str, Any]:
        return {
            "model": self._profile.id,
            "loaded": self.is_loaded,
            "load_ms": self._load_ms,
            "request_count": self._request_count,
            "rss_mb": self._process_rss_mb(),
            "last": self._last_metrics,
        }

    async def aclose(self) -> None:
        await self._terminate_proc()
        await self._client.aclose()
