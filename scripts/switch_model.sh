#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: Admin-only Mode 1 model switcher (llama-server on 127.0.0.1:8081 behind guard_proxy on 0.0.0.0:8080)
set -euo pipefail

TARGET="${1:-inkling}"
INKLING_DIR="${INKLING_DIR:-$HOME/inkling}"
LOG_FILE="$INKLING_DIR/logs/server.log"
PROXY_LOG="$INKLING_DIR/logs/guard_proxy.log"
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
  -c "$CTX" \
  -np "$NP" \
  --temp "$TEMP" \
  --host 127.0.0.1 \
  --port 8081 > "$LOG_FILE" 2>&1 &

echo "Started $ALIAS (PID $!, np=$NP, ctx=$CTX [$((CTX/NP))/slot], temp=$TEMP) on 127.0.0.1:8081. Waiting..."
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8081/health | grep -q '"ok"'; then
    echo "BACKEND READY: $ALIAS"
    break
  fi
  sleep 2
done

# Ensure guard_proxy is running on 0.0.0.0:8080
if ! pgrep -f "uvicorn guard_proxy:app" >/dev/null 2>&1; then
  (cd "$INKLING_DIR" && CUDA_VISIBLE_DEVICES="" nohup "$HOME/open-webui/venv/bin/uvicorn" guard_proxy:app --host 0.0.0.0 --port 8080 > "$PROXY_LOG" 2>&1 &)
  sleep 2
fi

if curl -sf http://127.0.0.1:8080/health | grep -q '"ok"'; then
  echo "READY: $ALIAS via Guard Proxy on 0.0.0.0:8080"
else
  echo "ERROR: Guard Proxy health check failed. Check $PROXY_LOG" >&2
  exit 1
fi
