#!/usr/bin/env python3
# 2026-12-04 Gemini CLI: Lean Guard Proxy with YAML config, privacy-safe JSON logs, /admin/metrics,
# client-disconnect cancellation, and localhost-only drain/ready endpoints for safe model switching.
import asyncio
from collections import OrderedDict
import hashlib
import io
import json
import logging
import os
import re
import struct
import subprocess
import time
import uuid
import wave
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

DEFAULTS: dict[str, Any] = {
    "upstream_url": "http://127.0.0.1:8081",
    "safe_prompt_tokens": 29000,
    "max_ctx_tokens": 32768,
    "request_timeout_seconds": 180,
    "max_in_flight": 12,
    "drain_timeout_seconds": 30,
    "metrics_cache_seconds": 3,
    # 2026-12-07 Gemini CLI: Two-stage pre-compact warning & cached auto-compact settings
    "compact_enabled": True,
    "compact_warn_tokens": 23000,
    "compact_trigger_tokens": 26000,
    "compact_keep_recent": 6,
    "compact_cache_size": 128,
    "compact_timeout_seconds": 45,
    "compact_max_tokens": 1024,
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
                    if isinstance(DEFAULTS[k], bool):
                        cfg[k] = v.lower() in ("1", "true", "yes", "on")
                    elif isinstance(DEFAULTS[k], int):
                        cfg[k] = int(v)
                    else:
                        cfg[k] = v
            break
    return cfg


CONFIG = load_config()
PUBLIC_DIR = Path.home() / "inkling" / "public"
# 2026-12-10 Gemini CLI: Serve WeForce 3D Avatar Assistant UI at / when avatar-web/dist is present.
AVATAR_DIST_DIR = Path(
    os.environ.get("AVATAR_WEB_DIST", str(Path.home() / "inkling" / "avatar-web" / "dist"))
)
# 2026-12-10 Gemini CLI: Optional 100% offline CPU-only Mandarin/English TTS (sherpa-onnx, 0 MB VRAM).
TTS_MODEL_DIR = Path(
    os.environ.get(
        "WEFORCE_TTS_MODEL_DIR",
        str(Path.home() / "inkling" / "models" / "tts" / "vits-melo-tts-zh_en"),
    )
)
_TTS_MAX_CHARS = 400
# 2026-12-10 Gemini CLI: Serialize OfflineTts.generate() to avoid C++ tokenizer thread-safety races under concurrent users.
_TTS_CONCURRENCY = asyncio.Semaphore(1)
_tts_engine: Any = None
_tts_load_attempted = False
_tts_load_error: str | None = None
_MD_CODE_BLOCK_RE = re.compile(r"```[\s\S]*?```")
_MD_INLINE_RE = re.compile(r"[`*_~#>]+")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_URL_RE = re.compile(r"https?://\S+")


def _clean_tts_text(raw: str) -> str:
    """Strip Markdown/URLs so TTS reads natural speech cleanly without code noise."""
    text = _MD_CODE_BLOCK_RE.sub("。", raw or "")
    text = _MD_LINK_RE.sub(r"\1", text)
    text = _URL_RE.sub("", text)
    text = _MD_INLINE_RE.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > _TTS_MAX_CHARS:
        text = text[:_TTS_MAX_CHARS]
    return text


def _encode_pcm_wav(samples: Any, sample_rate: int) -> bytes:
    """Encode float32 [-1, 1] mono samples into standard 16-bit PCM WAV bytes in memory."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        pcm = bytearray(len(samples) * 2)
        for i, s in enumerate(samples):
            val = int(max(-1.0, min(1.0, float(s))) * 32767.0)
            struct.pack_into("<h", pcm, i * 2, val)
        wf.writeframes(bytes(pcm))
    return buf.getvalue()


def _get_tts_engine() -> Any:
    """Lazy-load sherpa-onnx OfflineTts on CPU (0 MB VRAM); never raises on startup."""
    global _tts_engine, _tts_load_attempted, _tts_load_error
    if _tts_engine is not None:
        return _tts_engine
    if _tts_load_attempted:
        return None
    _tts_load_attempted = True
    try:
        import sherpa_onnx  # type: ignore[import-not-found]
    except Exception as exc:
        _tts_load_error = f"sherpa_onnx not installed: {exc}"
        return None

    model_file = TTS_MODEL_DIR / "model.onnx"
    tokens_file = TTS_MODEL_DIR / "tokens.txt"
    lexicon_file = TTS_MODEL_DIR / "lexicon.txt"
    if not (model_file.is_file() and tokens_file.is_file()):
        _tts_load_error = f"TTS model files not found in {TTS_MODEL_DIR}"
        return None

    dict_dir = TTS_MODEL_DIR / "dict"
    fst_files = [
        str(TTS_MODEL_DIR / name)
        for name in ("phone.fst", "date.fst", "number.fst")
        if (TTS_MODEL_DIR / name).is_file()
    ]
    vits_cfg = sherpa_onnx.OfflineTtsVitsModelConfig(
        model=str(model_file),
        lexicon=str(lexicon_file) if lexicon_file.is_file() else "",
        tokens=str(tokens_file),
        dict_dir=str(dict_dir) if dict_dir.is_dir() else "",
    )
    model_cfg = sherpa_onnx.OfflineTtsModelConfig(
        vits=vits_cfg,
        provider="cpu",
        num_threads=4,
    )
    tts_cfg = sherpa_onnx.OfflineTtsConfig(
        model=model_cfg,
        rule_fsts=",".join(fst_files),
        max_num_sentences=2,
    )
    if not tts_cfg.validate():
        _tts_load_error = "Invalid sherpa-onnx OfflineTtsConfig"
        return None
    _tts_engine = sherpa_onnx.OfflineTts(tts_cfg)
    _tts_load_error = None
    return _tts_engine


def _synthesize_wav_sync(text: str, speed: float = 1.0) -> bytes:
    engine = _get_tts_engine()
    if engine is None:
        raise RuntimeError(_tts_load_error or "Offline TTS engine unavailable")
    audio = engine.generate(text, sid=0, speed=speed)
    if not audio.samples:
        raise RuntimeError("TTS engine returned empty audio")
    return _encode_pcm_wav(audio.samples, audio.sample_rate)

TOO_LONG_MSG = (
    "⚠️ **【系統提示：內容或附件過長】**\n\n"
    "本次對話與附件合計約 **{tokens:,} tokens**，已超過地端主機單次安全上限（{safe:,} / {limit:,} tokens）。\n\n"
    "**建議處理方式：**\n"
    "1. 開啟一個**新對話**後重新上傳提問。\n"
    "2. 若是 Excel 報表，請先刪除空白列/無關欄位，或拆分單一工作表再上傳。\n"
    "3. 若是長篇 PDF，請分段提問或先擷取重點章節。"
)

TRUNCATED_SUFFIX_TMPL = (
    "\n\n---\n"
    "⚠️ **【系統提示】** 回覆因達到地端主機單次長度上限（{limit:,} tokens）而提前中斷。"
    "您可以輸入「**繼續**」，或開啟新對話並精簡附件內容。"
)

# 2026-12-07 Gemini CLI: User-facing pre-compact warning and post-compact transparency notices
PRE_COMPACT_WARN_TMPL = (
    "\n\n---\n"
    "💡 **【上下文提醒】** 目前對話已使用約 **{tokens:,} / {limit:,} tokens（{pct}%）**。"
    "接近上限時系統將自動壓縮早期對話；若需保留全部原始細節，建議先整理重點或開新對話。"
)

COMPACT_DONE_PREFIX_TMPL = (
    "🗜️ **【已自動壓縮早期對話】** 已將較早的 **{old_count} 則**對話濃縮為摘要"
    "（**{old_tokens:,} → {new_tokens:,} tokens**），完整保留最近 **{kept_count} 則**對話。"
    "{extra}\n\n---\n\n"
)

COMPACT_SYSTEM_PROMPT = (
    "你是專業的對話紀錄壓縮助手。請將以下早期對話濃縮成精簡的繁體中文重點摘要，"
    "務必保留：已確認的結論、關鍵數據/料號/檔名、程式碼架構與未解決問題；"
    "略過寒暄與已作廢的草稿。直接輸出條列摘要，不要加開場白。"
)

_GUARD_NOTICE_RE = re.compile(
    r"(?:\n\n---\n💡 \*\*【上下文提醒】\*\*[^\n]*|🗜️ \*\*【已自動壓縮早期對話】\*\*.*?\n\n---\n\n)",
    re.S,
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
            "pre_compact_warned": 0,
            "compacted": 0,
            "compact_cache_hits": 0,
            "compact_fallbacks": 0,
        }
        self._hw_cache_ts: float = 0.0
        self._hw_cache: dict[str, Any] = {}
        # In-memory LRU cache for older-prefix summaries (never written to disk for privacy)
        self.compact_cache: OrderedDict[str, str] = OrderedDict()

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


# 2026-12-07 Gemini CLI: Auto-compact helpers (strip old notices, replace base64 images, LRU cache, fail-safe fallback)
def _strip_guard_notices(text: str) -> str:
    return _GUARD_NOTICE_RE.sub("", text).strip()


def _serialize_older_messages(older: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for m in older:
        role = m.get("role", "user")
        c = m.get("content", "")
        if isinstance(c, str):
            cleaned = _strip_guard_notices(c)
        elif isinstance(c, list):
            parts = []
            for item in c:
                if not isinstance(item, dict):
                    continue
                if item.get("type") == "text":
                    parts.append(_strip_guard_notices(item.get("text", "")))
                elif item.get("type") == "image_url":
                    parts.append("[早期上傳圖片]")
            cleaned = " ".join(p for p in parts if p)
        else:
            cleaned = ""
        if cleaned:
            lines.append(f"[{role}] {cleaned}")
    return "\n".join(lines)


def _split_system_and_convo(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    system_msgs: list[dict[str, Any]] = []
    convo_msgs: list[dict[str, Any]] = []
    leading_sys = True
    for m in messages or []:
        if leading_sys and m.get("role") == "system":
            system_msgs.append(m)
        else:
            leading_sys = False
            convo_msgs.append(m)
    return system_msgs, convo_msgs


async def _compact_messages(
    messages: list[dict[str, Any]],
    model: str,
    est_tokens: int,
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    keep_recent = max(2, int(CONFIG["compact_keep_recent"]))
    system_msgs, convo_msgs = _split_system_and_convo(messages)
    if len(convo_msgs) <= keep_recent:
        return messages, None

    older = convo_msgs[:-keep_recent]
    recent = convo_msgs[-keep_recent:]
    older_text = _serialize_older_messages(older)
    if not older_text:
        return messages, None

    cache_key = hashlib.sha256(older_text.encode("utf-8")).hexdigest()
    cache_hit = False
    fallback = False
    summary = ""

    if cache_key in state.compact_cache:
        state.compact_cache.move_to_end(cache_key)
        summary = state.compact_cache[cache_key]
        cache_hit = True
        state.counters["compact_cache_hits"] = state.counters.get("compact_cache_hits", 0) + 1
    else:
        try:
            # Cap raw transcript sent to summarizer to avoid exceeding context during summarization
            transcript_excerpt = older_text[-48000:]
            r = await client.post(
                "/v1/chat/completions",
                json={
                    "model": model,
                    "stream": False,
                    "temperature": 0.2,
                    "max_tokens": int(CONFIG["compact_max_tokens"]),
                    "messages": [
                        {"role": "system", "content": COMPACT_SYSTEM_PROMPT},
                        {"role": "user", "content": transcript_excerpt},
                    ],
                },
                timeout=float(CONFIG["compact_timeout_seconds"]),
            )
            if r.status_code == 200:
                choices = r.json().get("choices") or []
                if choices:
                    summary = (choices[0].get("message", {}).get("content") or "").strip()
        except Exception:
            summary = ""

        if not summary:
            fallback = True
            state.counters["compact_fallbacks"] = state.counters.get("compact_fallbacks", 0) + 1
            summary = f"[系統降級備註：自動摘要逾時或失敗，已略過較早的 {len(older)} 則對話，僅保留最近 {len(recent)} 則完整紀錄。]"
        else:
            cache_limit = max(1, int(CONFIG["compact_cache_size"]))
            state.compact_cache[cache_key] = summary
            while len(state.compact_cache) > cache_limit:
                state.compact_cache.popitem(last=False)

    summary_msg = {
        "role": "system",
        "content": f"【早期對話摘要（共 {len(older)} 則）】\n{summary}",
    }
    compacted_messages = system_msgs + [summary_msg] + recent
    new_est = await _estimate_tokens(compacted_messages)
    state.counters["compacted"] = state.counters.get("compacted", 0) + 1
    return compacted_messages, {
        "old_count": len(older),
        "kept_count": len(recent),
        "old_tokens": est_tokens,
        "new_tokens": new_est,
        "cache_hit": cache_hit,
        "fallback": fallback,
    }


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
    avatar_idx = AVATAR_DIST_DIR / "index.html"
    if avatar_idx.exists():
        return FileResponse(avatar_idx)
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
            "compact_enabled": CONFIG["compact_enabled"],
            "compact_warn_tokens": CONFIG["compact_warn_tokens"],
            "compact_trigger_tokens": CONFIG["compact_trigger_tokens"],
            "compact_keep_recent": CONFIG["compact_keep_recent"],
            "compact_cache_entries": len(state.compact_cache),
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

    messages = body.get("messages", [])
    est = await _estimate_tokens(messages)
    safe_limit = CONFIG["safe_prompt_tokens"]
    max_ctx = CONFIG["max_ctx_tokens"]
    compact_info: dict[str, Any] | None = None
    pre_compact_warn = ""
    compact_prefix = ""

    # 2026-12-07 Gemini CLI: Two-stage context management (auto-compact at trigger, soft warning at warn threshold)
    if CONFIG["compact_enabled"]:
        _, convo_msgs = _split_system_and_convo(messages)
        if est >= CONFIG["compact_trigger_tokens"] and len(convo_msgs) > CONFIG["compact_keep_recent"]:
            state.in_flight += 1
            try:
                compacted_msgs, compact_info = await _compact_messages(messages, model, est)
            finally:
                state.in_flight = max(0, state.in_flight - 1)
            if compact_info is not None:
                body = dict(body)
                body["messages"] = compacted_msgs
                est = compact_info["new_tokens"]
                extra = "（摘要降級模式）" if compact_info["fallback"] else ""
                compact_prefix = COMPACT_DONE_PREFIX_TMPL.format(
                    old_count=compact_info["old_count"],
                    kept_count=compact_info["kept_count"],
                    old_tokens=compact_info["old_tokens"],
                    new_tokens=compact_info["new_tokens"],
                    extra=extra,
                )
        elif (
            CONFIG["compact_warn_tokens"] <= est < CONFIG["compact_trigger_tokens"]
            and len(convo_msgs) >= 4
        ):
            pct = min(99, round(est * 100 / max(1, max_ctx)))
            pre_compact_warn = PRE_COMPACT_WARN_TMPL.format(tokens=est, limit=max_ctx, pct=pct)
            state.counters["pre_compact_warned"] = state.counters.get("pre_compact_warned", 0) + 1

    if est > safe_limit:
        state.record(req_id, model, stream, est, t0, "blocked_too_long")
        msg = TOO_LONG_MSG.format(tokens=est, safe=safe_limit, limit=max_ctx)
        return _make_notice_response(model, msg, stream)

    truncated_suffix = TRUNCATED_SUFFIX_TMPL.format(limit=max_ctx)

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
                    c = ch.get("message", {}).get("content") or ""
                    if compact_prefix:
                        c = compact_prefix + c
                    if ch.get("finish_reason") == "length":
                        c = c + truncated_suffix
                        truncated = True
                    elif pre_compact_warn:
                        c = c + pre_compact_warn
                    ch["message"]["content"] = c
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
            # Emit post-compact notice immediately as first SSE chunk so UI never hangs blank
            if compact_prefix:
                cid = f"chatcmpl-guard-{uuid.uuid4().hex[:12]}"
                now = int(time.time())
                p_chunk = {
                    "id": cid, "object": "chat.completion.chunk", "created": now, "model": model,
                    "choices": [{"index": 0, "delta": {"role": "assistant", "content": compact_prefix}, "finish_reason": None}],
                }
                yield f"data: {json.dumps(p_chunk, ensure_ascii=False)}\n\n"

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
                            if choices:
                                fr = choices[0].get("finish_reason")
                                if fr == "length":
                                    outcome = "truncated"
                                    warn_chunk = {
                                        "id": j.get("id", "chatcmpl-guard"),
                                        "object": "chat.completion.chunk",
                                        "created": j.get("created", int(time.time())),
                                        "model": j.get("model", model),
                                        "choices": [{"index": 0, "delta": {"content": truncated_suffix}, "finish_reason": None}],
                                    }
                                    yield f"data: {json.dumps(warn_chunk, ensure_ascii=False)}\n\n"
                                elif fr == "stop" and pre_compact_warn:
                                    warn_chunk = {
                                        "id": j.get("id", "chatcmpl-guard"),
                                        "object": "chat.completion.chunk",
                                        "created": j.get("created", int(time.time())),
                                        "model": j.get("model", model),
                                        "choices": [{"index": 0, "delta": {"content": pre_compact_warn}, "finish_reason": None}],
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


# 2026-12-10 Gemini CLI: Offline CPU TTS endpoints (isolated from LLM chat; never logs input text).
@app.get("/v1/audio/status")
async def audio_status():
    model_ready = (TTS_MODEL_DIR / "model.onnx").is_file() and (TTS_MODEL_DIR / "tokens.txt").is_file()
    try:
        import sherpa_onnx  # noqa: F401
        pkg_ready = True
    except Exception:
        pkg_ready = False
    return {
        "available": bool(model_ready and pkg_ready),
        "engine": "sherpa-onnx",
        "model": TTS_MODEL_DIR.name,
        "provider": "cpu",
    }


@app.post("/v1/audio/speech")
async def audio_speech(request: Request):
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body"}, status_code=400)
    raw_text = str(payload.get("input") or "")
    cleaned = _clean_tts_text(raw_text)
    if not cleaned:
        return JSONResponse({"error": "Empty input text"}, status_code=400)
    try:
        speed = max(0.7, min(1.5, float(payload.get("speed", 1.05))))
    except Exception:
        speed = 1.05

    t0 = time.perf_counter()
    try:
        async with _TTS_CONCURRENCY:
            wav_bytes = await asyncio.to_thread(_synthesize_wav_sync, cleaned, speed)
    except RuntimeError as exc:
        return JSONResponse({"error": str(exc)}, status_code=503)
    except Exception as exc:
        logger.warning(json.dumps({"ts": round(time.time(), 3), "event": "tts_error", "error": type(exc).__name__}))
        return JSONResponse({"error": "TTS synthesis failed"}, status_code=500)

    # Privacy: log only metadata (char count + latency), never raw spoken text.
    logger.info(
        json.dumps(
            {
                "ts": round(time.time(), 3),
                "event": "tts_ok",
                "chars": len(cleaned),
                "bytes": len(wav_bytes),
                "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            }
        )
    )
    return Response(content=wav_bytes, media_type="audio/wav")


# 2026-12-10 Gemini CLI: Mount WeForce Avatar static asset directories before catch-all proxy.
for _subdir in ("assets", "avatar", "animations"):
    _dir = AVATAR_DIST_DIR / _subdir
    if _dir.is_dir():
        app.mount(f"/{_subdir}", StaticFiles(directory=str(_dir)), name=f"avatar-{_subdir}")


@app.api_route("/{full_path:path}", methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"])
async def proxy_all(full_path: str, request: Request):
    url = f"/{full_path}"
    if request.url.query:
        url += f"?{request.url.query}"
    body = await request.body()
    headers = {k: v for k, v in request.headers.items() if k.lower() not in ("host", "content-length")}
    r = await client.request(request.method, url, content=body, headers=headers)
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
