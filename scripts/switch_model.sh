#!/usr/bin/env bash
# 2026-12-04 Gemini CLI: Safe Mode 1 model switcher with Drain -> Restart -> Health Check -> Auto-Rollback
set -euo pipefail

TARGET="${1:-inkling}"
case "$TARGET" in
  inkling|qwen3|qwen4|qwen) ;;
  *) echo "Usage: $0 {inkling|qwen3|qwen4}" >&2; exit 1 ;;
esac

INKLING_DIR="/home/weforce/inkling"
ACTIVE_FILE="$INKLING_DIR/active_model"
PREV_MODEL="$(cat "$ACTIVE_FILE" 2>/dev/null || echo qwen3)"
DRAIN_MAX_SECONDS="${DRAIN_MAX_SECONDS:-30}"

cleanup_ready() {
  curl -sf -X POST http://127.0.0.1:8080/admin/ready >/dev/null 2>&1 || true
}
trap cleanup_ready EXIT

echo "[1/4] Draining new requests on Guard Proxy (prev=$PREV_MODEL -> target=$TARGET)..."
curl -sf -X POST http://127.0.0.1:8080/admin/drain >/dev/null 2>&1 || true

for i in $(seq 1 "$DRAIN_MAX_SECONDS"); do
  inflight="$(curl -sf http://127.0.0.1:8080/admin/metrics 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("in_flight",0))' 2>/dev/null || echo 0)"
  if [[ "$inflight" == "0" ]]; then
    echo "      Drain complete (in_flight=0)."
    break
  fi
  echo "      Waiting for $inflight in-flight request(s) (${i}/${DRAIN_MAX_SECONDS}s)..."
  sleep 1
done

echo "[2/4] Switching active_model to $TARGET and restarting weforce-llama.service..."
echo "$TARGET" > "$ACTIVE_FILE"
sudo systemctl restart weforce-llama.service

echo "[3/4] Waiting for backend /health..."
HEALTHY=0
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8081/health | grep -q '"ok"'; then
    HEALTHY=1
    break
  fi
  sleep 2
done

if [[ "$HEALTHY" -eq 1 ]]; then
  curl -sf -X POST http://127.0.0.1:8080/admin/ready >/dev/null 2>&1 || true
  echo "[4/4] READY: $TARGET active on port 8080 (persisted across reboot)."
  exit 0
fi

echo "ERROR: $TARGET failed health check! Rolling back to $PREV_MODEL..." >&2
echo "$PREV_MODEL" > "$ACTIVE_FILE"
sudo systemctl restart weforce-llama.service || true
for i in $(seq 1 30); do
  if curl -sf http://127.0.0.1:8081/health | grep -q '"ok"'; then
    echo "ROLLBACK OK: restored $PREV_MODEL." >&2
    exit 1
  fi
  sleep 2
done
echo "CRITICAL: Rollback to $PREV_MODEL also failed. Check journalctl -u weforce-llama." >&2
exit 2
