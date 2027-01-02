"""FastAPI entrypoint for the local Attainly PaddleOCR-VL-1.8 service.

Binds to 127.0.0.1 by default. Requires Bearer token authentication when
ATTAINLY_AI_SERVICE_TOKEN is set. Never logs private document contents.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import hmac
import io
import time

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile

from . import config
from .llm.runtime_manager import runtime_manager
from .model_manager import model_manager
from .routes.assistant import router as assistant_router
from .schemas import ExtractResponse, HealthResponse, PageText, ReadyResponse, TimingBreakdown


@asynccontextmanager
async def lifespan(_app: FastAPI):
    runtime_manager.start_reaper()
    try:
        yield
    finally:
        await runtime_manager.shutdown()


app = FastAPI(title="Attainly Local AI Service", version="1.1.0", lifespan=lifespan)
app.include_router(assistant_router)


def verify_token(authorization: str | None = Header(default=None)) -> None:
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


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        model_loaded=model_manager.is_loaded,
        model_dir_exists=config.MODEL_DIR.exists(),
        busy=model_manager.is_busy,
    )


@app.get("/ready", response_model=ReadyResponse)
def ready() -> ReadyResponse:
    model_ok = config.MODEL_DIR.exists()
    auth_ok = bool(config.SERVICE_TOKEN)
    return ReadyResponse(
        ready=model_ok and auth_ok,
        model_dir_exists=model_ok,
        auth_configured=auth_ok,
    )


@app.post("/extract", response_model=ExtractResponse, dependencies=[Depends(verify_token)])
async def extract(file: UploadFile = File(...)) -> ExtractResponse:
    content_type = (file.content_type or "").lower().strip()
    if content_type not in config.ALLOWED_MIMES:
        raise HTTPException(status_code=415, detail="Unsupported file type.")

    raw = await file.read()
    if not raw or len(raw) > config.MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="File is empty or exceeds size limit.")

    t0 = time.perf_counter()
    pages: list[PageText] = []
    device = "cpu"
    any_truncated = False
    agg_timings = {"model_load_ms": 0, "preprocess_ms": 0, "inference_ms": 0, "decode_ms": 0}

    try:
        if content_type == "application/pdf":
            import pymupdf
            from PIL import Image

            with pymupdf.open(stream=raw, filetype="pdf") as pdf:
                count = min(len(pdf), config.MAX_PDF_PAGES)
                for idx in range(count):
                    pix = pdf[idx].get_pixmap(dpi=150)
                    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    txt, trunc, device, t = model_manager.extract_image(img)
                    for k in agg_timings:
                        agg_timings[k] += t.get(k, 0)
                    any_truncated = any_truncated or trunc
                    pages.append(PageText(page_number=idx + 1, text=txt, truncated=trunc))
        else:
            from PIL import Image

            img = Image.open(io.BytesIO(raw))
            txt, trunc, device, t = model_manager.extract_image(img)
            for k in agg_timings:
                agg_timings[k] += t.get(k, 0)
            any_truncated = trunc
            pages.append(PageText(page_number=1, text=txt, truncated=trunc))
    except RuntimeError as exc:
        if str(exc) == "BUSY":
            raise HTTPException(status_code=429, detail="AI service is busy with another scan. Try again shortly.")
        raise HTTPException(status_code=500, detail="OCR inference failed.")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    total_ms = round((time.perf_counter() - t0) * 1000)
    print(
        f"[ai] extract device={device} pages={len(pages)} "
        f"load_ms={agg_timings['model_load_ms']} preprocess_ms={agg_timings['preprocess_ms']} "
        f"inference_ms={agg_timings['inference_ms']} decode_ms={agg_timings['decode_ms']} total_ms={total_ms}",
        flush=True,
    )
    combined = "\n\n".join(p.text for p in pages if p.text).strip()
    return ExtractResponse(
        model="PaddlePaddle/PaddleOCR-VL-1.8",
        text=combined,
        pages=pages,
        duration_ms=total_ms,
        truncated=any_truncated,
        device=device,
        timings_ms=TimingBreakdown(
            model_load_ms=agg_timings["model_load_ms"],
            preprocess_ms=agg_timings["preprocess_ms"],
            inference_ms=agg_timings["inference_ms"],
            decode_ms=agg_timings["decode_ms"],
            total_ms=total_ms,
        ),
    )
