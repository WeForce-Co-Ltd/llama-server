# Agent Execution Plan: Deploying Inkling Models on Hybrid Hardware (16GB VRAM + 96GB DDR)

## 1. Hardware & Environment Context
- **CPU**: Intel Core i7 (x86_64 with AVX2 / AVX-VNNI support)
- **GPU**: NVIDIA RTX 5070 (Blackwell Architecture, `sm_120`, **16GB GDDR7 VRAM**)
- **System RAM**: **96GB DDR**
- **NVIDIA Driver / CUDA**: Driver `580.95.05` / **CUDA `13.0`**
- **Hardware Bottleneck Constraint**: Unlike NVIDIA DGX Spark (which utilizes Unified Memory via SoC and tools like `hibana`), discrete PC architecture separates GPU VRAM and System DDR over the PCIe bus (~10x+ bandwidth drop). Therefore, **100% VRAM residency is mandatory for maximum token/s speed**, while 96GB DDR should only be used for strategic MoE expert offloading or KV cache tiering when exceeding 16GB limits.

---

## 2. Target Model & Quantization Selection

| Priority | Model Variant | Format & Quantization | Disk / VRAM Footprint | Target Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Default)** | **Inkling 2 Mini** (26.4B total / 3.4B active Looped MoE) | Unsloth Dynamic GGUF (`IQ3_S`) | ~10.5 GB | **Primary Daily Driver**: 100% GPU offload (`-ngl 99`), leaves ~5.5 GB VRAM for 16K–32K KV cache & vision projector. |
| **Tier 2 (High Precision)** | **Inkling 2 Mini** (26.4B total / 3.4B active Looped MoE) | Unsloth Dynamic GGUF (`Q4_K_XL`) | ~11.5 GB | **Precision Priority**: 100% GPU offload, suitable for 8K–16K context (requires `-ctk q8_0 -ctv q8_0` for longer context). |
| **Tier 3 (Experimental)** | **Inkling 2 Small** (594B total / 17B active MoE) | Extreme Quantization (`IQ1_S` / `IQ2_XXS`) | ~70 GB+ | **Heavy Offload Test**: Requires hybrid CPU+GPU execution utilizing the 96GB DDR pool (expect low single-digit token/s). |

*Note: Do NOT use the native 20GB NVFP4/MXFP8 weights for Tier 1/2 as they exceed 16GB VRAM and trigger unoptimized PCIe swapping.*

---

## 3. Execution Architecture & Optimization Strategies

### Strategy A: Pure VRAM Speed Mode (Recommended Default)
- **Engine**: `llama.cpp` (compiled with CUDA 13.0 & `CMAKE_CUDA_ARCHITECTURES=120`).
- **Memory Allocation**: Offload 100% of layers to GPU (`-ngl 99`).
- **KV Cache Compression**: Enable 8-bit KV cache quantization (`-ctk q8_0 -ctv q8_0`) to double effective context length inside the remaining ~4.5–5.5 GB VRAM without degrading reasoning quality.

### Strategy B: Hibana-Style Heterogeneous Offloading (For Long Context / Large MoE)
To replicate `hibana`'s memory hierarchy efficiency on discrete PC hardware without saturating PCIe bandwidth:
1. **Hot/Cold MoE Expert Split (`llama.cpp` `-ot` or `KTransformers`)**:
   - Pin Attention layers and Shared Experts inside the 16GB VRAM.
   - Keep Routed MoE Experts in the 96GB DDR RAM and compute cache-missed experts directly on the Intel i7 CPU using AVX instructions instead of transferring weights over PCIe.
2. **Tiered KV Cache Offloading (`LMCache` + `vLLM`/`SGLang`)**:
   - For multi-turn agentic workflows exceeding 32K–128K context, configure `LMCache` to evict inactive KV cache blocks from 16GB VRAM into the 96GB DDR RAM pool, avoiding redundant prefill computation.

---

## 4. Mandatory Inference Constraints (Anti-Loop & Accuracy Guardrails)
When configuring the inference server or agent client, enforce the following parameters strictly:
- **`temperature`: `1.0`** (CRITICAL: Inkling 2 Mini is tuned specifically for `temp=1.0`. Setting `temperature=0` or greedy decoding will cause severe repetitive token loops).
- **Tail Skipping**: **DISABLED** (Keep default behavior; enabling tail skipping degrades code generation and multi-step logic accuracy).

---

## 5. Step-by-Step Agent Action Checklist

- [ ] **Step 1: Verify Environment**
  - Confirm CUDA 13.0 toolkit (`nvcc --version`) and driver `580.95.05` (`nvidia-smi`) are active.
  - Ensure `cmake`, `gcc`/`clang`, and `huggingface-cli` are installed.
- [ ] **Step 2: Build/Fetch Inference Engine (`llama.cpp`)**
  - Clone or pull the latest `llama.cpp` repository (ensure support for Inkling Looped MoE architecture and MoE hybrid offloading).
  - Build with CUDA enabled targeting Blackwell (`-DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=120`).
- [ ] **Step 3: Download Model Weights**
  - Download `Inkling-2-Mini-IQ3_S.gguf` (or `Q4_K_XL`) from Unsloth's official Hugging Face repository into a local `./models` directory.
- [ ] **Step 4: Launch OpenAI-Compatible API Server**
  - Execute `llama-server` with the following baseline flags:
    ```bash
    ./build/bin/llama-server \
      -m ./models/Inkling-2-Mini-IQ3_S.gguf \
      -ngl 99 \
      -c 32768 \
      -ctk q8_0 -ctv q8_0 \
      --temp 1.0 \
      --host 127.0.0.1 --port 8080
    ```
- [ ] **Step 5: Validate & Optional Hybrid Tuning**
  - Run a test completion request via `curl` to verify `temperature: 1.0` behavior and monitor `nvidia-smi` to confirm VRAM stays under ~15.2 GB.
  - *(Optional)* If context exceeds 32K or testing Inkling 2 Small, introduce `-ot` tensor override flags to pin `ffn_.*_exps` tensors to `CPU` (96GB DDR).
