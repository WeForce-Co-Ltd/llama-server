#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: Admin-only Mode 1 model switcher for llama-server on 5070Ti (with optional mmproj vision)
set -euo pipefail

TARGET="${1:-inkling}"
INKLING_DIR="${INKLING_DIR:-$HOME/inkling}"
LOG_FILE="$INKLING_DIR/logs/server.log"
EXTRA_ARGS=()

case "$TARGET" in
  inkling)
    MODEL="$INKLING_DIR/models/Inkling-2-Mini-UD-Q3_K_XL.gguf"
    ALIAS="inkling-2-mini"
    NP=1
    TEMP="1.0"
    if [[ -f "$INKLING_DIR/models/mmproj-F16.gguf" ]]; then
      EXTRA_ARGS=(-mm "$INKLING_DIR/models/mmproj-F16.gguf")
    fi
    ;;
  qwen3|qwen)
    MODEL="$INKLING_DIR/models/Qwen3-8B-Q4_K_M.gguf"
    ALIAS="qwen3-8b"
    NP=4
    TEMP="0.7"
    ;;
  *)
    echo "Usage: $0 {inkling|qwen3}" >&2
    exit 1
    ;;
esac

if [[ ! -f "$MODEL" ]]; then
  echo "ERROR: Model not found: $MODEL" >&2
  exit 1
fi

pkill -f "$INKLING_DIR/bin/llama-server" 2>/dev/null || true
sleep 2

export LD_LIBRARY_PATH="/usr/local/cuda-12.9/lib64:${INKLING_DIR}/bin:${LD_LIBRARY_PATH:-}"
nohup "$INKLING_DIR/bin/llama-server" \
  -m "$MODEL" \
  --alias "$ALIAS" \
  "${EXTRA_ARGS[@]}" \
  -ngl 99 \
  -fa on \
  -ctk q8_0 \
  -ctv q8_0 \
  -c 32768 \
  -np "$NP" \
  --temp "$TEMP" \
  --host 0.0.0.0 \
  --port 8080 \
  --path "$INKLING_DIR/public" > "$LOG_FILE" 2>&1 &

echo "Started $ALIAS (PID $!, np=$NP, temp=$TEMP). Waiting for /health..."
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8080/health | grep -q '"ok"'; then
    echo "READY: $ALIAS on port 8080"
    exit 0
  fi
  sleep 2
done
echo "ERROR: $ALIAS did not become healthy in 120s. Check $LOG_FILE" >&2
exit 1
