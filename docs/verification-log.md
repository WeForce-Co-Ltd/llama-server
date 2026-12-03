# Verification Log (`5070Ti`)

## Stage 1 — Hardware & Environment Audit (PASSED — 2026-12-02)
- **Host**: `weforce-System-Product-Name` (Ubuntu 24.04.2 LTS, initial kernel `6.14.0-34-generic` → upgraded to `7.0.0-44-generic` on 2026-12-03)
- **GPU**: `NVIDIA GeForce RTX 5070 Ti` (Blackwell `sm_120`, `16,303 MiB` total VRAM)
- **Driver / CUDA**: NVIDIA Driver `580.178.04` (upgraded from `580.95.05`) / Local CUDA Toolkit `12.9` (`/usr/local/cuda-12.9`)
- **CPU**: `Intel(R) Core(TM) Ultra 7 265K` (20 cores)
- **Memory**: `93 GiB` usable DRAM + `14 GiB` Swap
- **Disk**: `/home` on `/dev/nvme1n1p4` — **1.7 TB free**

## Stage 2 — Inference Engine & CUDA Device Verification (PASSED — 2026-12-02)
- Used Unsloth's patched fork release **`b12858-mix-86f7dbf`** (`app-b12858-mix-86f7dbf-linux-x64-cuda12-newer.tar.gz`) linked against `/usr/local/cuda-12.9/lib64` to avoid mainline Inkling 2 Mini dequantization gibberish and missing `libcudart.so.13`.
- Verified device detection: `CUDA0: NVIDIA GeForce RTX 5070 Ti (15837 MiB, 15251 MiB free)`.

## Stage 3 — Model Downloads (PASSED — 2026-12-02)
All three files downloaded cleanly into `~/inkling/models/` using auto-resuming `aria2c`:
- `Inkling-2-Mini-UD-Q3_K_XL.gguf` — `12.70 GiB`
- `Qwen3-8B-Q4_K_M.gguf` — `4.68 GiB`
- `mmproj-F16.gguf` — `610 MiB` (Inkling 2 Mini Vision Projector)

## Stage 4 & 5 — Production Launch & Benchmarks (PASSED — 2026-12-02 / 2026-12-03)

### Benchmark Summary (RTX 5070 Ti, `-ngl 99 -fa on -ctk q8_0 -ctv q8_0 -c 32768`)

| Model | Flags | VRAM Used (Free) | Prompt Speed | Decode Speed | Verified Output |
|---|---|---|---|---|---|
| **Inkling 2 Mini (`UD-Q3_K_XL`)** | `-np 1 --temp 1.0` | `14,225 MiB` (`1,613 MiB` free) | `133.3 tok/s` | **`101.7 tok/s`** | Clean Python code (`math.isqrt`), zero loop |
| **Inkling 2 Mini + Vision (`mmproj-F16`)** | `-np 1 --temp 1.0 -mm mmproj-F16.gguf` | **`14,671 MiB`** (`1,167 MiB` free) | — | — | `GET /health` ok; `input_modalities: ['text', 'image', 'video']` |
| **Qwen3-8B (`Q4_K_M`)** | `-np 4 --temp 0.7` | **`7,689 MiB`** (`8,149 MiB` free) | **`841.2 tok/s`** | **`133.5 tok/s`** | `GET /health` ok; 4 concurrent slots |

### Web UI & Mode 1 Switching
- Deployed zero-dependency offline Web UI at `~/inkling/public/index.html` (`--path ~/inkling/public`), verified `HTTP/1.1 200 OK` on port `8080`.
- Supports real-time streaming, collapsible reasoning, live `tok/s`, and drag-and-drop text/code/image attachments.
- Admin-only Mode 1 switching via `~/inkling/switch_model.sh {inkling|qwen3}`.

## Stage 6 — Open WebUI Deployment for Excel/PDF/Word & RAG (PASSED — 2026-12-03)
- Installed via `uv` + isolated Python `3.11.18` venv (`~/open-webui/venv`) with **CPU-only PyTorch**, `open-webui`, `openpyxl`, `xlrd`, and `xlsxwriter`.
- Launch script `~/open-webui/start_webui.sh` enforces `CUDA_VISIBLE_DEVICES=""`, `OPENAI_API_BASE_URL=http://127.0.0.1:8080/v1`, `ENABLE_OLLAMA_API=false`, `DATA_DIR=$HOME/open-webui/data`, port `3000`.
- **Verified Results**:
  - `HEAD http://127.0.0.1:3000/` → `HTTP/1.1 200 OK` (`uvicorn`)
  - `GET http://127.0.0.1:8080/health` → `{"status":"ok"}`
  - **VRAM impact**: `7,429 MiB` vs `7,425 MiB` before launch (**~0 MiB VRAM overhead**)
  - **RAM impact**: `3.8 GiB` total system used (`89 GiB` available out of `93 GiB`)

## Stage 7 — 32K/Slot Context Upgrade & Guard Proxy (PASSED — 2026-12-03)
- **Root cause fixed**: `-c 32768 -np 4` split context to `8,192` tokens/slot, causing large Excel uploads to truncate (`n_tokens = 8191, truncated = 1`).
- Upgraded `qwen3` in `scripts/switch_model.sh` to **`-c 98304 -np 3`** (`n_ctx_slot = 32768` per user, `12,601 MiB` VRAM used / `3,237 MiB` free). Verified real Excel workbook analysis succeeded in Open WebUI.
- Deployed `scripts/guard_proxy.py` (`0.0.0.0:8080` → `127.0.0.1:8081`, CPU-only):
  - Pre-check via `/tokenize`: intercepts prompts `> 29,000` tokens (verified with 120K-token test) and returns clear Traditional Chinese guidance.
  - Post-check: appends Traditional Chinese notice whenever `finish_reason == "length"` (verified on both streaming and non-streaming responses).
