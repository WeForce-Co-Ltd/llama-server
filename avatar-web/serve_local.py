#!/usr/bin/env python3
"""
Code Attribution:
Timestamp: 2026-12-10
Author: Gemini CLI
Note: Lightweight local preview & reverse-proxy server for WeForce avatar-web/dist.
      Serves static assets and proxies /health + /v1/* (including SSE streaming) to llama-server
      with zero CORS issues and no Node runtime required.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

DIST_DIR = Path(__file__).resolve().parent / "dist"
LLAMA_URL = os.environ.get("LLAMA_SERVER_URL", "http://127.0.0.1:8080").rstrip("/")
HOST = os.environ.get("AVATAR_HOST", "127.0.0.1")
PORT = int(os.environ.get("AVATAR_PORT", "4173"))

app = FastAPI(title="WeForce Avatar Web Proxy")
client = httpx.AsyncClient(base_url=LLAMA_URL, timeout=httpx.Timeout(120.0, connect=10.0))


@app.on_event("shutdown")
async def _shutdown() -> None:
    await client.aclose()


@app.api_route("/health", methods=["GET"])
async def proxy_health() -> Response:
    r = await client.get("/health")
    return Response(content=r.content, status_code=r.status_code, media_type="application/json")


@app.api_route("/v1/{path:path}", methods=["GET", "POST", "OPTIONS"])
async def proxy_v1(path: str, request: Request) -> Response:
    body = await request.body()
    headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() in ("content-type", "authorization", "accept")
    }
    req = client.build_request(request.method, f"/v1/{path}", content=body, headers=headers)
    upstream = await client.send(req, stream=True)
    content_type = upstream.headers.get("content-type", "application/json")

    async def stream_gen():
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()

    return StreamingResponse(stream_gen(), status_code=upstream.status_code, media_type=content_type)


app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static")

if __name__ == "__main__":
    # macOS Silicon optimization: Force main and spawned sub-processes to E-Cores
    if sys.platform == "darwin":
        os.system(f"taskpolicy -b -p {os.getpid()}")
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")
