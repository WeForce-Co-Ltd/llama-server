# Verification Log (`192.168.0.100`)

## Stage 1 — Hardware & Environment Audit (PASSED)
- **Date**: 2026-12-02
- **Host**: `weforce@192.168.0.100` (`weforce-System-Product-Name`, Ubuntu 24.04.2 LTS, kernel `6.14.0-34-generic`)
- **GPU**: `NVIDIA GeForce RTX 5070 Ti` (Blackwell `sm_120`)
  - Total VRAM: `16,303 MiB`
  - Desktop overhead (`Xorg` + `gnome-remote-desktop-daemon` + `gnome-shell`): `377 MiB`
  - Free VRAM: `15,461 MiB` (~15.1 GiB)
- **Driver / CUDA**:
  - NVIDIA Driver: `580.95.05` (max supported CUDA 13.0)
  - Installed CUDA Toolkit: `/usr/local/cuda-12.9` (`nvcc 12.9.86`)
- **CPU**: `Intel(R) Core(TM) Ultra 7 265K` (20 cores)
- **Memory**: `93 GiB` usable DRAM (`MemTotal: 98,201,692 kB`, 90 GiB available) + `14 GiB` Swap
- **Disk**: `/home` on `/dev/nvme1n1p4` — **1.7 TB free**

## Stage 2 — Inference Engine & CUDA Device Verification (PASSED)
- **Finding 1 (Mainline Compatibility)**: Mainline `llama.cpp` can output gibberish on Inkling 2 Mini's Unsloth dynamic NVFP4 quant scales; switched to Unsloth's patched fork release **`b12858-mix-86f7dbf`**.
- **Finding 2 (CUDA 13 vs CUDA 12.9 Runtime)**:
  - Initial test of `app-b12858-mix-86f7dbf-linux-x64-cuda13-portable.tar.gz` returned `Available devices: (none)` because `ldd libggml-cuda.so` required `libcudart.so.13` / `libcublas.so.13` (not installed on host).
  - Switched to `app-b12858-mix-86f7dbf-linux-x64-cuda12-newer.tar.gz` (313 MB) with `LD_LIBRARY_PATH=/usr/local/cuda-12.9/lib64:~/inkling/bin`.
- **Verified Output**:
  ```text
  version: 1.1.0-dev (build 12858, commit 35002c6ef)
  Available devices:
    CUDA0: NVIDIA GeForce RTX 5070 Ti (15837 MiB, 15251 MiB free)
  ```

## Stage 3 — Model Weights Download (IN PROGRESS)
- **Model**: `unsloth/Inkling-2-Mini-GGUF` → `Inkling-2-Mini-UD-Q3_K_XL.gguf` (**12.70 GiB**, Mean KLD `0.0174`, `96.3%` top-1 agreement).
- **Finding 3 (Real HF Sizes)**: `UD-Q4_K_XL` is actually **16.42 GiB** (exceeds 15.1 GiB free VRAM); `UD-Q3_K_XL` (12.70 GiB) is the optimal 100%-VRAM quant.
- **Downloader Optimization**: Switched from single-stream `curl` (~500 KB/s) to `aria2c -x 16 -s 16 -c` into `~/inkling/models/`.

## Stage 4 & 5 — Server Launch & Inference Benchmark (PENDING)
- [ ] Launch `~/inkling/start_server.sh` (`-ngl 99 -fa on -ctk q8_0 -ctv q8_0 -c 32768 -np 1 --temp 1.0 --host 0.0.0.0 --port 8080`)
- [ ] Verify `GET /health` returns `{"status":"ok"}`
- [ ] Verify `POST /v1/chat/completions` with `temperature: 1.0` (coherent output, no loop, record `prompt_per_second` & `predicted_per_second`)
- [ ] Verify `nvidia-smi` VRAM stays under `15.0 GiB` with zero OOM
