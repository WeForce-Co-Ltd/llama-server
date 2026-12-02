#!/usr/bin/env bash
# 2026-12-02 Gemini CLI: Launch Unsloth patched llama-server for Inkling 2 Mini on RTX 5070 Ti (16GB VRAM)
set -euo pipefail

INKLING_DIR="${INKLING_DIR:-$HOME/inkling}"
CUDA_LIB_DIR="${CUDA_LIB_DIR:-/usr/local/cuda-12.9/lib64}"
MODEL_PATH="${MODEL_PATH:-$INKLING_DIR/models/Inkling-2-Mini-UD-Q3_K_XL.gguf}"
HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8080}"
CTX_SIZE="${CTX_SIZE:-32768}"

export LD_LIBRARY_PATH="${CUDA_LIB_DIR}:${INKLING_DIR}/bin:${LD_LIBRARY_PATH:-}"

if [[ ! -f "$MODEL_PATH" ]]; then
  echo "ERROR: Model file not found: $MODEL_PATH" >&2
  exit 1
fi

exec "$INKLING_DIR/bin/llama-server" \
  -m "$MODEL_PATH" \
  --alias "inkling-2-mini" \
  -ngl 99 \
  -fa on \
  -ctk q8_0 \
  -ctv q8_0 \
  -c "$CTX_SIZE" \
  -np 1 \
  --temp 1.0 \
  --host "$HOST" \
  --port "$PORT"
