"""Lazy, single-flight PaddleOCR-VL-1.8 model manager with idle auto-unload."""

from __future__ import annotations

import gc
import os
import threading
import time
from typing import Any

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

from . import config


class ModelManager:
    """Loads PaddleOCR-VL-1.8 once on demand, enforces single-flight inference,
    and unloads after IDLE_UNLOAD_SECONDS to keep RAM free on 16 GB laptops.
    Heavy imports (torch, transformers, PIL) are strictly deferred until first OCR call.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._model: Any = None
        self._processor: Any = None
        self._device: str = "cpu"
        self._state: str = "IDLE"
        self._last_used: float = 0.0
        self._stop_event = threading.Event()
        self._reaper = threading.Thread(target=self._idle_reaper_loop, daemon=True)
        self._reaper.start()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def is_busy(self) -> bool:
        return self._infer_lock.locked()

    @property
    def state(self) -> str:
        return self._state

    def _idle_reaper_loop(self) -> None:
        poll_s = min(15, max(5, config.IDLE_UNLOAD_SECONDS // 4))
        while not self._stop_event.wait(poll_s):
            if self._model is None or self._infer_lock.locked():
                continue
            if time.monotonic() - self._last_used >= config.IDLE_UNLOAD_SECONDS:
                self.unload()

    def unload(self) -> bool:
        with self._lock:
            if self._model is None:
                self._state = "IDLE"
                return False
            self._state = "UNLOADING"
            self._model = None
            self._processor = None
            gc.collect()
            try:
                import torch

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass
            self._state = "IDLE"
            return True

    def _ensure_loaded(self) -> tuple[Any, Any, str]:
        with self._lock:
            if self._model is not None and self._processor is not None:
                return self._model, self._processor, self._device

            if not config.MODEL_DIR.exists():
                self._state = "FAILED"
                raise FileNotFoundError(f"Model directory not found: {config.MODEL_DIR}")

            self._state = "LOADING"
            try:
                import torch
                from transformers import AutoModelForImageTextToText, AutoProcessor

                torch.set_num_threads(config.CPU_THREADS)
                device = "cuda" if torch.cuda.is_available() else "cpu"
                dtype = (
                    torch.bfloat16
                    if device == "cuda" and torch.cuda.is_bf16_supported()
                    else torch.float32
                )
                processor = AutoProcessor.from_pretrained(str(config.MODEL_DIR), local_files_only=True)
                model = (
                    AutoModelForImageTextToText.from_pretrained(
                        str(config.MODEL_DIR),
                        dtype=dtype,
                        local_files_only=True,
                    )
                    .to(device)
                    .eval()
                )
            except Exception:
                self._state = "FAILED"
                raise
            self._model = model
            self._processor = processor
            self._device = device
            self._state = "READY"
            self._last_used = time.monotonic()
            return model, processor, device

    def extract_image(self, image: Any) -> tuple[str, bool, str, dict[str, int]]:
        # Non-blocking acquire so concurrent callers fail fast with 429 instead of exhausting RAM
        if not self._infer_lock.acquire(blocking=False):
            raise RuntimeError("BUSY")

        try:
            import torch
            from PIL import ImageOps

            t_load0 = time.perf_counter()
            was_loaded = self._model is not None
            model, processor, device = self._ensure_loaded()
            model_load_ms = 0 if was_loaded else round((time.perf_counter() - t_load0) * 1000)
            self._state = "BUSY"

            t_prep0 = time.perf_counter()
            rgb = ImageOps.exif_transpose(image).convert("RGB")
            messages = [
                {
                    "role": "user",
                    "content": [
                        {"type": "image", "image": rgb},
                        {"type": "text", "text": "OCR:"},
                    ],
                }
            ]
            inputs = processor.apply_chat_template(
                messages,
                add_generation_prompt=True,
                tokenize=True,
                return_dict=True,
                return_tensors="pt",
                processor_kwargs={
                    "images_kwargs": {
                        "size": {
                            "shortest_edge": processor.image_processor.size["shortest_edge"],
                            "longest_edge": config.MAX_PIXELS,
                        }
                    }
                },
            ).to(device)
            preprocess_ms = round((time.perf_counter() - t_prep0) * 1000)

            t_inf0 = time.perf_counter()
            with torch.inference_mode():
                outputs = model.generate(
                    **inputs,
                    max_new_tokens=config.MAX_NEW_TOKENS,
                    do_sample=False,
                    use_cache=True,
                )
            inference_ms = round((time.perf_counter() - t_inf0) * 1000)

            t_dec0 = time.perf_counter()
            gen_ids = outputs[0, inputs["input_ids"].shape[-1] :].tolist()
            hit_limit = len(gen_ids) >= config.MAX_NEW_TOKENS
            if gen_ids[-1:] == [processor.tokenizer.eos_token_id]:
                gen_ids.pop()
                hit_limit = False
            text = processor.decode(gen_ids, skip_special_tokens=True).strip()
            decode_ms = round((time.perf_counter() - t_dec0) * 1000)

            self._last_used = time.monotonic()
            timings = {
                "model_load_ms": model_load_ms,
                "preprocess_ms": preprocess_ms,
                "inference_ms": inference_ms,
                "decode_ms": decode_ms,
                "total_ms": model_load_ms + preprocess_ms + inference_ms + decode_ms,
            }
            return text, hit_limit, device, timings
        finally:
            if self._model is not None:
                self._state = "READY"
            else:
                self._state = "IDLE"
            self._infer_lock.release()


model_manager = ModelManager()
