#!/usr/bin/env bash
# 2026-12-04 Gemini CLI: systemd ExecStart wrapper supporting qwen3, inkling, and qwen4 (Engram in 96GB RAM)
set -euo pipefail

INKLING_DIR="/home/weforce/inkling"
TARGET="$(cat "$INKLING_DIR/active_model" 2>/dev/null || echo qwen3)"
EXTRA_ARGS=()
KV_TYPE="q8_0"

case "$TARGET" in
  inkling)
    MODEL="$INKLING_DIR/models/Inkling-2-Mini-UD-Q3_K_XL.gguf"
    ALIAS="inkling-2-mini"
    NP=1
    CTX=32768
    TEMP="1.0"
    if [[ -f "$INKLING_DIR/models/mmproj-F16.gguf" ]]; then
      EXTRA_ARGS=(-mm "$INKLING_DIR/models/mmproj-F16.gguf")
    fi
    ;;
  qwen3)
    MODEL="$INKLING_DIR/models/Qwen3-8B-Q4_K_M.gguf"
    ALIAS="qwen3-8b"
    NP=3
    CTX=98304
    TEMP="0.7"
    ;;
  qwen4)
    MODEL="$INKLING_DIR/models/qwen4/Qwen4-35B-A3B-UD-IQ2_S-00001-of-00002.gguf"
    ALIAS="qwen4-35b-a3b"
    NP=1
    # 2026-12-07 Gemini CLI: Expand Qwen4 context window to 64K (hybrid linear attention has minimal KV overhead)
    CTX=65536
    KV_TYPE="q4_0"
    TEMP="0.7"
    EXTRA_ARGS=(--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU)
    # 2026-12-07 Gemini CLI: Mount Qwen4 vision projector (mmproj-F16.gguf) when present
    if [[ -f "$INKLING_DIR/models/qwen4/mmproj-F16.gguf" ]]; then
      EXTRA_ARGS+=(-mm "$INKLING_DIR/models/qwen4/mmproj-F16.gguf")
    fi
    ;;
  *)
    echo "Unknown model target: $TARGET" >&2
    exit 1
    ;;
esac

export LD_LIBRARY_PATH="/usr/local/cuda-12.9/lib64:${INKLING_DIR}/bin:${LD_LIBRARY_PATH:-}"
exec "$INKLING_DIR/bin/llama-server" \
  -m "$MODEL" \
  --alias "$ALIAS" \
  "${EXTRA_ARGS[@]}" \
  -ngl 99 \
  -fa on \
  -ctk "$KV_TYPE" \
  -ctv "$KV_TYPE" \
  -c "$CTX" \
  -np "$NP" \
  --temp "$TEMP" \
  --host 127.0.0.1 \
  --port 8081
