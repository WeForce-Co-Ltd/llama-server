#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: systemd ExecStart wrapper for llama-server reading ~/inkling/active_model
set -euo pipefail

INKLING_DIR="/home/weforce/inkling"
TARGET="$(cat "$INKLING_DIR/active_model" 2>/dev/null || echo qwen3)"
EXTRA_ARGS=()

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
  qwen3|qwen)
    MODEL="$INKLING_DIR/models/Qwen3-8B-Q4_K_M.gguf"
    ALIAS="qwen3-8b"
    NP=3
    CTX=98304
    TEMP="0.7"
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
  -ctk q8_0 \
  -ctv q8_0 \
  -c "$CTX" \
  -np "$NP" \
  --temp "$TEMP" \
  --host 127.0.0.1 \
  --port 8081
