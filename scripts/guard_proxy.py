#!/usr/bin/env python3
# 2026-12-03 Gemini CLI: Lightweight context-length guard proxy for llama-server (0.0.0.0:8080 -> 127.0.0.1:8081)
import json
import time
import uuid
from pathlib import Path

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

UPSTREAM = "http://127.0.0.1:8081"
PUBLIC_DIR = Path.home() / "inkling" / "public"
SAFE_PROMPT_TOKENS = 29000  # Leave ~3.7K tokens headroom inside 32,768/slot context
MAX_CTX_TOKENS = 32768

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

app = FastAPI(title="WeForce llama-server Guard Proxy")
client = httpx.AsyncClient(base_url=UPSTREAM, timeout=httpx.Timeout(300.0, connect=10.0))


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


def _make_warning_response(model: str, msg: str, stream: bool):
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


@app.post("/v1/chat/completions")
async def chat_completions(request: Request):
    body = await request.json()
    model = body.get("model", "local-llm")
    stream = bool(body.get("stream", False))

    est = await _estimate_tokens(body.get("messages", []))
    if est > SAFE_PROMPT_TOKENS:
        msg = TOO_LONG_MSG.format(tokens=est, safe=SAFE_PROMPT_TOKENS, limit=MAX_CTX_TOKENS)
        return _make_warning_response(model, msg, stream)

    if not stream:
        r = await client.post("/v1/chat/completions", json=body)
        if r.status_code == 400 and "exceed_context" in r.text:
            msg = TOO_LONG_MSG.format(tokens=max(est, MAX_CTX_TOKENS), safe=SAFE_PROMPT_TOKENS, limit=MAX_CTX_TOKENS)
            return _make_warning_response(model, msg, False)
        if r.status_code == 200:
            data = r.json()
            for ch in data.get("choices", []):
                if ch.get("finish_reason") == "length":
                    c = ch.get("message", {}).get("content") or ""
                    ch["message"]["content"] = c + TRUNCATED_SUFFIX
            return JSONResponse(data)
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))

    async def _stream_proxy():
        async with client.stream("POST", "/v1/chat/completions", json=body) as r:
            if r.status_code == 400:
                err_text = (await r.aread()).decode("utf-8", errors="ignore")
                if "exceed_context" in err_text or "context" in err_text.lower():
                    msg = TOO_LONG_MSG.format(tokens=max(est, MAX_CTX_TOKENS), safe=SAFE_PROMPT_TOKENS, limit=MAX_CTX_TOKENS)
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
                yield f"data: {json.dumps({'error': err_text}, ensure_ascii=False)}\n\n"
                return

            async for line in r.aiter_lines():
                if not line:
                    yield "\n"
                    continue
                if line.startswith("data: ") and line != "data: [DONE]":
                    try:
                        j = json.loads(line[6:])
                        choices = j.get("choices") or []
                        if choices and choices[0].get("finish_reason") == "length":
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
