#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: Launch Open WebUI on CPU-only (0 MiB VRAM) connected to local llama-server:8080
set -euo pipefail

WEBUI_DIR="${WEBUI_DIR:-$HOME/open-webui}"
LOG_FILE="$WEBUI_DIR/logs/webui.log"

pkill -f "$WEBUI_DIR/venv/bin/open-webui" 2>/dev/null || true
sleep 1

export CUDA_VISIBLE_DEVICES=""
export DATA_DIR="$WEBUI_DIR/data"
export OPENAI_API_BASE_URL="http://127.0.0.1:8080/v1"
export OPENAI_API_KEY="sk-local"
export ENABLE_OLLAMA_API="false"
export WEBUI_AUTH="true"

nohup "$WEBUI_DIR/venv/bin/open-webui" serve --host 0.0.0.0 --port 3000 > "$LOG_FILE" 2>&1 &
echo "Started Open WebUI (PID $!) on port 3000 (CUDA_VISIBLE_DEVICES=''). Waiting for HTTP 200..."

for i in $(seq 1 90); do
  if curl -sf http://127.0.0.1:3000/health >/dev/null 2>&1 || curl -sfI http://127.0.0.1:3000/ | grep -q "200 OK"; then
    echo "READY: Open WebUI on port 3000"
    exit 0
  fi
  sleep 2
done
echo "ERROR: Open WebUI did not become ready in 180s. Tail of $LOG_FILE:" >&2
tail -n 20 "$LOG_FILE" >&2
exit 1
