# llama-server (WeForce Local LLM Deployment)

Local OpenAI-compatible LLM inference server deployment running **Inkling 2 Mini** (Thinking Machines Lab 26.2B / 3.4B active Looped MoE) on **Unsloth's patched `llama.cpp`** (`b12858-mix-86f7dbf`).

## Target Host Hardware (`192.168.0.100`)

| Component | Spec | Notes |
|---|---|---|
| **Hostname / OS** | `weforce-System-Product-Name` / Ubuntu 24.04.2 LTS (`6.14.0-34-generic`) | |
| **GPU** | NVIDIA GeForce RTX 5070 Ti (Blackwell `sm_120`, 16,303 MiB GDDR7) | ~377 MiB used by desktop; **~15.1 GiB free** |
| **Driver / CUDA** | Driver `580.95.05` (CUDA 13.0) / Local Toolkit `CUDA 12.9` (`/usr/local/cuda-12.9`) | Uses `cuda12-newer` Unsloth build |
| **CPU** | Intel Core Ultra 7 265K (20 cores, AVX2 / AVX-VNNI) | |
| **System RAM** | 96 GB DDR (93 GiB usable, 14 GiB Swap) | Headroom for future `-ot` MoE offload / KV tiering |
| **Storage** | 1.8 TB NVMe (`/home`, 1.7 TB free) | Deployment root: `~/inkling/` |

## Engine & Model Selection

- **Inference Engine**: [unslothai/llama.cpp](https://github.com/unslothai/llama.cpp/releases/tag/b12858-mix-86f7dbf) (`app-b12858-mix-86f7dbf-linux-x64-cuda12-newer.tar.gz`)
  - *Why Unsloth's build?* Mainline `llama.cpp` can output gibberish on Inkling 2 Mini's custom NVFP4/dynamic quant scales. Unsloth's build fixes this and runs up to 1.9x faster.
- **Primary Model**: [`unsloth/Inkling-2-Mini-GGUF`](https://huggingface.co/unsloth/Inkling-2-Mini-GGUF) — `Inkling-2-Mini-UD-Q3_K_XL.gguf` (**12.70 GiB**)
  - Mean KLD vs `UD-Q8_K_XL`: `0.0174` (`96.3%` top-1 token agreement).
  - Fits 100% in VRAM (`-ngl 99`) with ~2.4 GiB headroom for Flash Attention + Q8_0 KV cache.
  - *Note*: `UD-Q4_K_XL` is 16.42 GiB on disk and exceeds 15.1 GiB free VRAM.

## Quick Start

```bash
# On 192.168.0.100
./scripts/start_server.sh
```

### Health Check & Test Request

```bash
curl http://192.168.0.100:8080/health

curl http://192.168.0.100:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "inkling-2-mini",
    "temperature": 1.0,
    "max_tokens": 256,
    "messages": [{"role": "user", "content": "Write a Python one-liner to reverse a string."}]
  }'
```

## Critical Guardrails

- **Always set `temperature: 1.0`** in client requests. Inkling 2 Mini is tuned for `temp=1.0`; greedy decoding (`temperature: 0`) causes repetitive token loops.
- **Keep Flash Attention enabled (`-fa on`)**: required for `-ctv q8_0` KV cache quantization and keeps 32K context VRAM under 14.5 GiB.
- **Do not commit `.gguf` weights or binary tarballs** to this repository.
