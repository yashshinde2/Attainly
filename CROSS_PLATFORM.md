# Cross-Platform Development Guide (Windows 11 & Ubuntu 24.04 LTS)

Attainly uses a **single repository and `master` branch** across Windows 11 x64 and Ubuntu 24.04 LTS x86_64.
Platform-specific artifacts (`.venv`, `llama-server` binaries, `node_modules`, `.next*`) always stay local to each OS.

## 1. Standard Update Workflow (Both OSes)
```bash
git pull --ff-only origin master
pnpm setup:local
pnpm doctor:local    # Note: pnpm v12 reserves built-in `pnpm doctor`
pnpm demo:ai         # or: pnpm dev:ai
```

## 2. First-Time Windows 11 Setup
```powershell
git clone https://github.com/yashshinde2/Attainly.git
cd Attainly
pnpm setup:local
pnpm doctor:local
pnpm models:verify
pnpm dev:ai
```
Default AI workspace on Windows: `D:\Attainly-AI` when present, otherwise `%USERPROFILE%\Attainly-AI`.

## 3. First-Time Ubuntu 24.04 LTS Setup
```bash
git clone https://github.com/yashshinde2/Attainly.git
cd Attainly
bash scripts/setup-linux.sh
pnpm setup:local
pnpm doctor:local
pnpm models:verify
pnpm dev:ai
```
Default AI workspace on Linux: `~/Attainly-AI` (override with `ATTAINLY_AI_WORKSPACE`).

Build pinned Linux CPU `llama-server` (`b13837`) once on Ubuntu:
```bash
git clone https://github.com/ggml-org/llama.cpp.git ~/llama-src
cd ~/llama-src && git checkout b13837
cmake -B build -DGGML_NATIVE=ON && cmake --build build --config Release --target llama-server -j$(nproc)
mkdir -p ~/Attainly-AI/assistant/runtime/b13837
cp build/bin/llama-server ~/Attainly-AI/assistant/runtime/b13837/llama-server
chmod +x ~/Attainly-AI/assistant/runtime/b13837/llama-server
```

## 4. Shared Model Storage (Avoid Duplicate Multi-GB Downloads)
Set `ATTAINLY_SHARED_MODELS_DIR` on both OSes to point to a shared drive/directory containing:
- `assistant/models/Qwen3.5-4B-Q4_K_M.gguf`
- `paddleocr-vl-1.8/`

Virtual environments (`.venv`), `llama-server` binaries, `node_modules`, and `.next*` remain OS-specific under `ATTAINLY_AI_WORKSPACE`.

Alternatively, import existing verified models without redownloading:
```bash
pnpm models:install --only qwen35-4b --import-from /path/to/assistant/models
pnpm models:install --only paddleocr-vl-1.8 --import-from /path/to/models/paddleocr-vl-1.8
```

## 5. Switching Operating Systems & Local Database Sync
- **Never** copy physical PostgreSQL data directories between Windows and Linux.
- Use logical dumps for isolated local dev databases:
  ```bash
  pg_dump -h 127.0.0.1 -p 55435 -U postgres -Fc attainly_local > attainly_local.dump
  pg_restore -h 127.0.0.1 -p 55435 -U postgres -d attainly_local --no-owner attainly_local.dump
  ```
- After pulling new Prisma migrations, apply only to your isolated local DB (`127.0.0.1:55435`):
  ```bash
  pnpm exec prisma migrate deploy && pnpm exec prisma generate
  ```
- Line endings are normalized automatically via `.gitattributes` (`.sh` strictly LF; `.bat`/`.cmd`/`.ps1` CRLF).

## 6. Continuous Integration
- Existing PostgreSQL security CI remains unchanged.
- `.github/workflows/cross-platform.yml` runs lightweight checks on both `ubuntu-latest` and `windows-latest` without downloading multi-GB model weights.
