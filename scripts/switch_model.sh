#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: Admin-only Mode 1 model switcher persisted across reboots via systemd
set -euo pipefail

TARGET="${1:-inkling}"
case "$TARGET" in
  inkling|qwen3|qwen) ;;
  *) echo "Usage: $0 {inkling|qwen3}" >&2; exit 1 ;;
esac

echo "$TARGET" > /home/weforce/inkling/active_model
sudo systemctl restart weforce-llama.service

echo "Switching to $TARGET via weforce-llama.service. Waiting for /health..."
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8080/health | grep -q '"ok"'; then
    echo "READY: $TARGET on port 8080 (persisted across reboot)"
    exit 0
  fi
  sleep 2
done
echo "ERROR: $TARGET did not become healthy in 120s." >&2
exit 1
