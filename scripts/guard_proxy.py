#!/usr/bin/env python3
# 2026-12-04 Gemini CLI: Lean Guard Proxy with YAML config, privacy-safe JSON logs, /admin/metrics,
# client-disconnect cancellation, and localhost-only drain/ready endpoints for safe model switching.
import asyncio
import json
import logging
import os
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

DEFAULTS: dict[str, Any] = {
    "upstream_url": "http://127.0.0.1:8081",
    "safe_prompt_tokens": 29000,
    "max_ctx_tokens": 32768,
    "request_timeout_seconds": 180,
    "max_in_flight": 12,
    "drain_timeout_seconds": 30,
    "metrics_cache_seconds": 3,
}


def load_config(path: Path | None = None) -> dict[str, Any]:
    cfg = dict(DEFAULTS)
    candidates = []
    if path is not None:
        candidates.append(path)
    elif os.environ.get("GUARD_CONFIG_PATH"):
        candidates.append(Path(os.environ["GUARD_CONFIG_PATH"]))
    else:
        candidates.extend([
            Path.home() / "inkling" / "config" / "guard_config.yaml",
            Path(__file__).resolve().parents[1] / "config" / "guard_config.yaml",
        ])

    for p in candidates:
        if p.is_file():
            for raw in p.read_text(encoding="utf-8").splitlines():
                line = raw.split("#", 1)[0].strip()
                if not line or ":" not in line:
                    continue
                k, v = line.split(":", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k in cfg:
                    if isinstance(DEFAULTS[k], int):
                        cfg[k] = int(v)
                    else:
                        cfg[k] = v
            break
    return cfg


CONFIG = load_config()
PUBLIC_DIR = Path.home() / "inkling" / "public"

TOO_LONG_MSG = (
    "⚠️ **【系統提示：內容或附件過長】**\n\n"
    "本次對話與附件合計約 **{tokens:,} tokens**，已超過地端主機單次安全上限（{safe:,} / {limit:,} tokens）。\n\n"
    "**建議處理方式：**\n"
    "1. 開啟一個**新對話**後重新上傳提問。\n"
    "2. 若是 Excel 報表，請先刪除空白列/無關欄位，或拆分單一工作表再上傳。\n"
    "3. 若是長篇 PDF，請分段提問或先擷取重點章節。"
)

TRUNCATED_SUFFIX = (
    "\n\n---\n"
    "⚠️ **【系統提示】** 回覆因達到地端主機單次長度上限（32K tokens）而提前中斷。"
    "您可以輸入「**繼續**」，或開啟新對話並精簡附件內容。"
)

DRAINING_MSG = (
    "⏳ **【系統提示：模型切換中】**\n\n"
    "管理者正在切換地端 AI 模型，請稍候約 **10 秒** 後重新送出您的問題。"
)

OVERLOADED_MSG = (
    "⏳ **【系統提示：目前使用人數較多】**\n\n"
    "地端主機同時處理佇列已滿，請稍候幾秒後再重試。"
)

logger = logging.getLogger("weforce.guard_proxy")
if not logger.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_h)
logger.setLevel(logging.INFO)
logger.propagate = False


class ProxyState:
    def __init__(self) -> None:
        self.draining: bool = False
        self.in_flight: int = 0
        self.counters: dict[str, int] = {
            "ok": 0,
            "blocked_too_long": 0,
            "truncated": 0,
            "cancelled": 0,
            "draining_rejected": 0,
            "overloaded_rejected": 0,
            "errors": 0,
        }
        self._hw_cache_ts: float = 0.0
        self._hw_cache: dict[str, Any] = {}

    def record(self, req_id: str, model: str, stream: bool, est_tokens: int, t0: float, outcome: str) -> None:
        self.counters[outcome] = self.counters.get(outcome, 0) + 1
        # Privacy guarantee: log ONLY metadata, NEVER prompt or completion text
        entry = {
            "ts": round(time.time(), 3),
            "req_id": req_id,
            "model": model,
            "stream": stream,
            "est_tokens": est_tokens,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "outcome": outcome,
            "in_flight": self.in_flight,
        }
        logger.info(json.dumps(entry, ensure_ascii=False))

    def get_hardware_snapshot(self) -> dict[str, Any]:
        now = time.time()
        ttl = CONFIG["metrics_cache_seconds"]
        if self._hw_cache and (now - self._hw_cache_ts) < ttl:
            return self._hw_cache

        snap: dict[str, Any] = {"gpu": None, "ram": None, "loadavg": None}
        try:
            p = subprocess.run(
                [
                    "nvidia-smi",
                    "--query-gpu=name,memory.used,memory.free,utilization.gpu,temperature.gpu",
                    "--format=csv,noheader,nounits",
                ],
                text=True,
                capture_output=True,
                timeout=2,
            )
            if p.returncode == 0 and p.stdout.strip():
                parts = [x.strip() for x in p.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 5:
                    snap["gpu"] = {
                        "name": parts[0],
                        "vram_used_mib": int(parts[1]),
                        "vram_free_mib": int(parts[2]),
                        "util_pct": int(parts[3]),
                        "temp_c": int(parts[4]),
                    }
        except Exception:
            pass

        try:
            meminfo = Path("/proc/meminfo").read_text(encoding="utf-8")
            vals = {}
            for line in meminfo.splitlines():
                if line.startswith(("MemTotal:", "MemAvailable:", "SwapTotal:", "SwapFree:")):
                    k, rest = line.split(":", 1)
                    vals[k] = int(rest.strip().split()[0]) // 1024  # MiB
            if vals:
                snap["ram"] = {
                    "total_mib": vals.get("MemTotal", 0),
                    "available_mib": vals.get("MemAvailable", 0),
                    "swap_used_mib": max(0, vals.get("SwapTotal", 0) - vals.get("SwapFree", 0)),
                }
        except Exception:
            pass

        try:
            snap["loadavg"] = [round(x, 2) for x in os.getloadavg()]
        except Exception:
            pass

        self._hw_cache = snap
        self._hw_cache_ts = now
        return snap


state = ProxyState()
app = FastAPI(title="WeForce llama-server Guard Proxy")
client = httpx.AsyncClient(
    base_url=CONFIG["upstream_url"],
    timeout=httpx.Timeout(float(CONFIG["request_timeout_seconds"]), connect=10.0),
)


def _require_localhost(request: Request) -> None:
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        raise HTTPException(status_code=403, detail="Admin control allowed from localhost only")


def _flatten_text(messages) -> str:
    parts = []
    for m in messages or []:
        c = m.get("content", "")
        if isinstance(c, str):
            parts.append(c)
        elif isinstance(c, list):
            for item in c:
                if isinstance(item, dict) and item.get("type") == "text":
                    parts.append(item.get("text", ""))
    return "\n".join(parts)


async def _estimate_tokens(messages) -> int:
    text = _flatten_text(messages)
    if not text:
        return 0
    if len(text) < 12000:
        return len(text)
    try:
        r = await client.post("/tokenize", json={"content": text}, timeout=10.0)
        if r.status_code == 200:
            toks = r.json().get("tokens")
            if isinstance(toks, list):
                return len(toks)
    except Exception:
        pass
    return int(len(text) / 1.2)


def _make_notice_response(model: str, msg: str, stream: bool):
    cid = f"chatcmpl-guard-{uuid.uuid4().hex[:12]}"
    now = int(time.time())
    if not stream:
        return JSONResponse({
            "id": cid,
            "object": "chat.completion",
            "created": now,
            "model": model,
            "choices": [{
                "index": 0,
                "message": {"role": "assistant", "content": msg},
                "finish_reason": "stop",
            }],
        })

    async def _sse():
        chunk1 = {
            "id": cid, "object": "chat.completion.chunk", "created": now, "model": model,
            "choices": [{"index": 0, "delta": {"role": "assistant", "content": msg}, "finish_reason": None}],
        }
        chunk2 = {
            "id": cid, "object": "chat.completion.chunk", "created": now, "model": model,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        }
        yield f"data: {json.dumps(chunk1, ensure_ascii=False)}\n\n"
        yield f"data: {json.dumps(chunk2, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(_sse(), media_type="text/event-stream")


@app.get("/")
async def index():
    idx = PUBLIC_DIR / "index.html"
    if idx.exists():
        return FileResponse(idx)
    return JSONResponse({"status": "ok", "service": "llama-server-guard"})


@app.get("/admin/metrics")
async def admin_metrics():
    return JSONResponse({
        "draining": state.draining,
        "in_flight": state.in_flight,
        "counters": dict(state.counters),
        "config": {
            "safe_prompt_tokens": CONFIG["safe_prompt_tokens"],
            "max_ctx_tokens": CONFIG["max_ctx_tokens"],
            "max_in_flight": CONFIG["max_in_flight"],
            "request_timeout_seconds": CONFIG["request_timeout_seconds"],
        },
        "hardware": state.get_hardware_snapshot(),
    })


@app.post("/admin/drain")
async def admin_drain(request: Request):
    _require_localhost(request)
    state.draining = True
    return JSONResponse({"draining": True, "in_flight": state.in_flight})


@app.post("/admin/ready")
async def admin_ready(request: Request):
    _require_localhost(request)
    state.draining = False
    return JSONResponse({"draining": False, "in_flight": state.in_flight})


@app.post("/v1/chat/completions")
async def chat_completions(request: Request):
    req_id = uuid.uuid4().hex[:10]
    t0 = time.perf_counter()
    body = await request.json()
    model = body.get("model", "local-llm")
    stream = bool(body.get("stream", False))

    if state.draining:
        state.record(req_id, model, stream, 0, t0, "draining_rejected")
        return _make_notice_response(model, DRAINING_MSG, stream)

    if state.in_flight >= CONFIG["max_in_flight"]:
        state.record(req_id, model, stream, 0, t0, "overloaded_rejected")
        return _make_notice_response(model, OVERLOADED_MSG, stream)

    est = await _estimate_tokens(body.get("messages", []))
    safe_limit = CONFIG["safe_prompt_tokens"]
    max_ctx = CONFIG["max_ctx_tokens"]
    if est > safe_limit:
        state.record(req_id, model, stream, est, t0, "blocked_too_long")
        msg = TOO_LONG_MSG.format(tokens=est, safe=safe_limit, limit=max_ctx)
        return _make_notice_response(model, msg, stream)

    if not stream:
        state.in_flight += 1
        try:
            r = await client.post("/v1/chat/completions", json=body)
            if r.status_code == 400 and "exceed_context" in r.text:
                state.record(req_id, model, False, max(est, max_ctx), t0, "blocked_too_long")
                msg = TOO_LONG_MSG.format(tokens=max(est, max_ctx), safe=safe_limit, limit=max_ctx)
                return _make_notice_response(model, msg, False)
            if r.status_code == 200:
                data = r.json()
                truncated = False
                for ch in data.get("choices", []):
                    if ch.get("finish_reason") == "length":
                        c = ch.get("message", {}).get("content") or ""
                        ch["message"]["content"] = c + TRUNCATED_SUFFIX
                        truncated = True
                state.record(req_id, model, False, est, t0, "truncated" if truncated else "ok")
                return JSONResponse(data)
            state.record(req_id, model, False, est, t0, "errors")
            return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
        except asyncio.CancelledError:
            state.record(req_id, model, False, est, t0, "cancelled")
            raise
        except Exception:
            state.record(req_id, model, False, est, t0, "errors")
            raise
        finally:
            state.in_flight = max(0, state.in_flight - 1)

    async def _stream_proxy():
        state.in_flight += 1
        outcome = "ok"
        try:
            async with client.stream("POST", "/v1/chat/completions", json=body) as r:
                if r.status_code == 400:
                    err_text = (await r.aread()).decode("utf-8", errors="ignore")
                    if "exceed_context" in err_text or "context" in err_text.lower():
                        outcome = "blocked_too_long"
                        msg = TOO_LONG_MSG.format(tokens=max(est, max_ctx), safe=safe_limit, limit=max_ctx)
                        cid = f"chatcmpl-guard-{uuid.uuid4().hex[:12]}"
                        now = int(time.time())
                        c1 = {"id": cid, "object": "chat.completion.chunk", "created": now, "model": model,
                              "choices": [{"index": 0, "delta": {"role": "assistant", "content": msg}, "finish_reason": None}]}
                        c2 = {"id": cid, "object": "chat.completion.chunk", "created": now, "model": model,
                              "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
                        yield f"data: {json.dumps(c1, ensure_ascii=False)}\n\n"
                        yield f"data: {json.dumps(c2, ensure_ascii=False)}\n\n"
                        yield "data: [DONE]\n\n"
                        return
                    outcome = "errors"
                    yield f"data: {json.dumps({'error': err_text}, ensure_ascii=False)}\n\n"
                    return

                async for line in r.aiter_lines():
                    if await request.is_disconnected():
                        outcome = "cancelled"
                        return
                    if not line:
                        yield "\n"
                        continue
                    if line.startswith("data: ") and line != "data: [DONE]":
                        try:
                            j = json.loads(line[6:])
                            choices = j.get("choices") or []
                            if choices and choices[0].get("finish_reason") == "length":
                                outcome = "truncated"
                                warn_chunk = {
                                    "id": j.get("id", "chatcmpl-guard"),
                                    "object": "chat.completion.chunk",
                                    "created": j.get("created", int(time.time())),
                                    "model": j.get("model", model),
                                    "choices": [{"index": 0, "delta": {"content": TRUNCATED_SUFFIX}, "finish_reason": None}],
                                }
                                yield f"data: {json.dumps(warn_chunk, ensure_ascii=False)}\n\n"
                        except Exception:
                            pass
                    yield line + "\n"
        except asyncio.CancelledError:
            outcome = "cancelled"
            raise
        except Exception:
            outcome = "errors"
            raise
        finally:
            state.in_flight = max(0, state.in_flight - 1)
            state.record(req_id, model, True, est, t0, outcome)

    return StreamingResponse(_stream_proxy(), media_type="text/event-stream")


@app.api_route("/{full_path:path}", methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"])
async def proxy_all(full_path: str, request: Request):
    url = f"/{full_path}"
    if request.url.query:
        url += f"?{request.url.query}"
    body = await request.body()
    headers = {k: v for k, v in request.headers.items() if k.lower() not in ("host", "content-length")}
    r = await client.request(request.method, url, content=body, headers=headers)
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
