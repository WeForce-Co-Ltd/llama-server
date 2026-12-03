#!/usr/bin/env bash
# 2026-12-03 Gemini CLI: 1-command local health & smoke test for WeForce 5070Ti AI stack
set -euo pipefail

echo "=== 1. Systemd Services ==="
for svc in weforce-llama weforce-guard-proxy weforce-open-webui; do
  state="$(systemctl is-active "$svc" || true)"
  echo "  $svc: $state"
  [[ "$state" == "active" ]] || { echo "FAIL: $svc is not active" >&2; exit 1; }
done

echo "=== 2. Endpoints ==="
curl -sf http://127.0.0.1:8080/health | grep -q '"ok"' && echo "  :8080/health -> OK"
curl -sfI http://127.0.0.1:3000/ | grep -q "200 OK" && echo "  :3000/       -> 200 OK"

echo "=== 3. Active Model & GPU VRAM ==="
echo "  active_model: $(cat "$HOME/inkling/active_model" 2>/dev/null || echo unknown)"
nvidia-smi --query-gpu=name,driver_version,memory.used,memory.free --format=csv,noheader

echo "=== 4. Guard Proxy Smoke Check (>29K token intercept) ==="
python3 -c "
import urllib.request, json
payload = {'model':'qwen3-8b','stream':False,'max_tokens':16,'messages':[{'role':'user','content':'資料列 '*15000}]}
req = urllib.request.Request('http://127.0.0.1:8080/v1/chat/completions', data=json.dumps(payload).encode(), headers={'Content-Type':'application/json'})
with urllib.request.urlopen(req, timeout=15) as r:
    msg = json.loads(r.read().decode())['choices'][0]['message']['content']
assert '內容或附件過長' in msg, f'Unexpected reply: {msg}'
print('  Guard Proxy intercept -> PASS')
"

echo "ALL CHECKS PASSED."
