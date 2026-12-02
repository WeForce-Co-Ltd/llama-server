# Execution Plan: Inkling 2 Mini on `192.168.0.100` (gstack Autoplan)

## 1. Verified Hardware & Environment (`192.168.0.100`)
| Component | Verified Spec | Impact on Plan |
|---|---|---|
| **GPU** | NVIDIA GeForce RTX 5070 Ti (Blackwell `sm_120`, 16,303 MiB total, **15,461 MiB / ~15.1 GiB free**) | Desktop uses 377 MiB; keep inference VRAM <= **14.5 GiB** |
| **Driver / CUDA** | Driver `580.95.05` (supports CUDA 13.0); local toolkit `nvcc 12.9` | Use Unsloth prebuilt `cuda13-portable` tarball (bundles CUDA 13 runtime + Inkling patches) |
| **CPU** | Intel Core Ultra 7 265K (20 cores, AVX2 / AVX-VNNI) | Fast CPU fallback for `-ot` hybrid MoE if ever needed |
| **RAM** | 93 GiB usable (90 GiB free) + 14 GiB Swap | Headroom for future hybrid offload or KV tiering |
| **Disk** | `/home` has **1.7 TB free** NVMe (`/dev/nvme1n1p4`) | Store runtime and models under `~/inkling/` |

---

## 2. Architecture & Auto-Decisions (gstack 6 Principles)

1. **Engine — Prebuilt Unsloth `llama.cpp` (`b12858-mix-86f7dbf`, `linux-x64-cuda13-portable`)** *(Mechanical — Reuse Ladder + Completeness)*
   - Mainline `llama.cpp` can output gibberish on Inkling 2 Mini's custom NVFP4/dynamic quant scales.
   - Unsloth's `b12858-mix-86f7dbf` portable CUDA 13 build includes Inkling 2 Mini fixes (up to 1.9x faster), requires zero `cmake` compilation, and avoids system CUDA 12.9 vs 13.0 mismatches.
2. **Primary Model — `Inkling-2-Mini-UD-Q3_K_XL.gguf` (12.70 GiB)** *(Mechanical — Hard VRAM Constraint)*
   - Original plan's `Q4_K_XL` (~11.5 GB estimate) is actually **16.42 GiB** on Hugging Face and will NOT fit in 15.1 GiB free VRAM.
   - `UD-Q3_K_XL` (12.70 GiB, KLD `0.0174`, `96.3%` top-1 accuracy) is the highest-precision quant that fits 100% in VRAM (`-ngl 99`) while leaving **~2.4 GiB** for KV cache + compute buffers.
   - Fallback if 32K context + vision OOMs: `UD-IQ3_XXS` (10.86 GiB, ~4.2 GiB headroom).
3. **Server Flags — `-ngl 99 -fa on -ctk q8_0 -ctv q8_0 -c 32768 -np 1 --temp 1.0 --host 0.0.0.0 --port 8080`** *(Mechanical — Pragmatic + Explicit)*
   - `-fa on` is required for `-ctv q8_0` and slashes KV/attention memory at 32K context.
   - `-np 1` dedicates the full 32K KV cache to one slot (no hidden slot splitting).
   - `--temp 1.0` sets the anti-loop default (clients must also send `temperature: 1.0`).
   - `--host 0.0.0.0` allows direct LAN access from Mac (`192.168.0.103`) to `http://192.168.0.100:8080/v1`.

---

## 3. Execution Steps

- [ ] **Step 1**: Create `~/inkling/{bin,models,logs}` on `192.168.0.100`.
- [ ] **Step 2**: Download & extract `app-b12858-mix-86f7dbf-linux-x64-cuda13-portable.tar.gz` (430 MB) from `unslothai/llama.cpp` releases; verify `llama-server --version`.
- [ ] **Step 3**: Download `Inkling-2-Mini-UD-Q3_K_XL.gguf` (12.70 GiB) from `unsloth/Inkling-2-Mini-GGUF` into `~/inkling/models/` with resumable `curl -C - -L`.
- [ ] **Step 4**: Launch `llama-server` with a reusable start script `~/inkling/start_server.sh` (backgrounded with log at `~/inkling/logs/server.log`).
- [ ] **Step 5**: Verify:
  - `/health` returns `{"status":"ok"}`.
  - Test `/v1/chat/completions` with `temperature: 1.0` (coherent, non-looping response + measure `tokens/s`).
  - Check `nvidia-smi` to confirm VRAM stays under **15.0 GiB** with zero OOM.

## GSTACK REVIEW REPORT
- **CEO / Scope**: Locked to Tier 1+2 daily driver (`Inkling-2-Mini-UD-Q3_K_XL`) on 100% VRAM first; Tier 3 (`Inkling-2-Small` 594B) deferred until daily driver is verified.
- **Eng / Risks Addressed**: Caught mainline `llama.cpp` gibberish bug (switched to Unsloth `b12858-mix-86f7dbf`), caught real HF file sizes (`Q4_K_XL` is 16.42 GiB > 15.1 GiB free VRAM), added missing `-fa on` and `-np 1`, accounted for 377 MiB Gnome VRAM overhead.
- **Status**: Ready to execute immediately.
