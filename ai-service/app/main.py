"""FastAPI entrypoint for the local Attainly PaddleOCR-VL-1.8 service.

Binds to 127.0.0.1 by default. Requires Bearer token authentication when
ATTAINLY_AI_SERVICE_TOKEN is set. Never logs private document contents.
"""

from __future__ import annotations

import hmac
import io
import time

import pymupdf
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from PIL import Image

from . import config
from .model_manager import model_manager
from .schemas import ExtractResponse, HealthResponse, PageText, ReadyResponse

app = FastAPI(title="Attainly Local PaddleOCR-VL Service", version="1.0.0")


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

    try:
        if content_type == "application/pdf":
            with pymupdf.open(stream=raw, filetype="pdf") as pdf:
                count = min(len(pdf), config.MAX_PDF_PAGES)
                for idx in range(count):
                    pix = pdf[idx].get_pixmap(dpi=150)
                    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    txt, trunc, device = model_manager.extract_image(img)
                    any_truncated = any_truncated or trunc
                    pages.append(PageText(page_number=idx + 1, text=txt, truncated=trunc))
        else:
            img = Image.open(io.BytesIO(raw))
            txt, trunc, device = model_manager.extract_image(img)
            any_truncated = trunc
            pages.append(PageText(page_number=1, text=txt, truncated=trunc))
    except RuntimeError as exc:
        if str(exc) == "BUSY":
            raise HTTPException(status_code=429, detail="AI service is busy with another scan. Try again shortly.")
        raise HTTPException(status_code=500, detail="OCR inference failed.")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    combined = "\n\n".join(p.text for p in pages if p.text).strip()
    return ExtractResponse(
        model="PaddlePaddle/PaddleOCR-VL-1.8",
        text=combined,
        pages=pages,
        duration_ms=round((time.perf_counter() - t0) * 1000),
        truncated=any_truncated,
        device=device,
    )
