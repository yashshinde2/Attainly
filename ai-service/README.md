# Attainly Local AI Service (`PaddleOCR-VL-1.8`)

Optional, authenticated FastAPI wrapper around locally hosted `PaddlePaddle/PaddleOCR-VL-1.8` (0.9B).
**Never commit model weights, `.venv/`, or private documents.**

## Start Locally (Windows PowerShell)

```powershell
$env:ATTAINLY_AI_SERVICE_TOKEN = "replace-with-a-random-local-secret"
$env:ATTAINLY_AI_MODEL_DIR = "D:\Attainly-AI\models\paddleocr-vl-1.8"
$env:HF_HUB_OFFLINE = "1"
$env:TRANSFORMERS_OFFLINE = "1"
cd D:\Attainly\ai-service
D:\Attainly-AI\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8010
```

## Stop

Press `Ctrl+C`. Idle models automatically unload after `ATTAINLY_AI_IDLE_UNLOAD_SECONDS` (default `300s`).
