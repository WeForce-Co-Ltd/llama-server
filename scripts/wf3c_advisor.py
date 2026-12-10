#!/usr/bin/env python3
"""
Code Attribution:
Timestamp: 2026-12-10
Author: Gemini CLI
Note: Standalone wf3c.com.tw AI Audio Shopping Advisor server (default port 8082).
      Completely isolated from internal port 8080 assistant; reuses local llama-server (8081)
      and offline TTS (8080) with 0 MB extra VRAM.
"""
from __future__ import annotations

import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

LLM_UPSTREAM_URL = os.environ.get("WF3C_LLM_UPSTREAM", "http://127.0.0.1:8081").rstrip("/")
TTS_UPSTREAM_URL = os.environ.get("WF3C_TTS_UPSTREAM", "http://127.0.0.1:8080").rstrip("/")
AVATAR_DIST_DIR = Path(
    os.environ.get("AVATAR_WEB_DIST", str(Path.home() / "inkling" / "avatar-web" / "dist"))
)
CATALOG_PATH = Path(
    os.environ.get(
        "WF3C_CATALOG_PATH",
        str(Path(__file__).resolve().parents[1] / "data" / "wf3c_catalog.json"),
    )
)
FAQ_PATH = Path(
    os.environ.get(
        "WF3C_FAQ_PATH",
        str(Path(__file__).resolve().parents[1] / "config" / "wf3c_faq.md"),
    )
)

logger = logging.getLogger("weforce.wf3c_advisor")
if not logger.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(_h)
logger.setLevel(logging.INFO)
logger.propagate = False


class CatalogStore:
    def __init__(self, catalog_path: Path, faq_path: Path) -> None:
        self.catalog_path = catalog_path
        self.faq_path = faq_path
        self.synced_at_iso: str = ""
        self.products: list[dict[str, Any]] = []
        self.faq_text: str = ""
        self.reload()

    def reload(self) -> dict[str, Any]:
        if self.catalog_path.is_file():
            data = json.loads(self.catalog_path.read_text(encoding="utf-8"))
            self.synced_at_iso = str(data.get("synced_at_iso") or "")
            self.products = list(data.get("products") or [])
        else:
            self.synced_at_iso = ""
            self.products = []

        if self.faq_path.is_file():
            self.faq_text = self.faq_path.read_text(encoding="utf-8").strip()
        else:
            self.faq_text = ""

        return self.summary()

    def summary(self) -> dict[str, Any]:
        brands = sorted({str(p.get("brand") or "") for p in self.products if p.get("brand")})
        categories = sorted({str(p.get("category") or "") for p in self.products if p.get("category")})
        in_stock = sum(1 for p in self.products if p.get("in_stock"))
        return {
            "mode": "wf3c",
            "title": "沃福仕 wf3c.com.tw AI 音訊導購顧問",
            "product_count": len(self.products),
            "in_stock_count": in_stock,
            "synced_at_iso": self.synced_at_iso,
            "brands": brands,
            "categories": categories,
        }


def _extract_budget_bounds(query: str) -> tuple[int | None, int | None]:
    """Parse Chinese/numeric budget hints like '萬元內', '5000以下', '1萬到2萬', '15000元左右'."""
    q = query.replace(",", "").replace("，", "")
    lo: int | None = None
    hi: int | None = None

    m_range = re.search(r"(\d+(?:\.\d+)?)\s*萬?\s*[到至~～\-]\s*(\d+(?:\.\d+)?)\s*(萬)?", q)
    if m_range:
        a = float(m_range.group(1))
        b = float(m_range.group(2))
        if m_range.group(3) == "萬":
            b *= 10000
            if a < 100:
                a *= 10000
        elif "萬" in m_range.group(0):
            if a < 100:
                a *= 10000
            if b < 100:
                b *= 10000
        return int(min(a, b)), int(max(a, b))

    if re.search(r"萬元[以內下]|一萬[元]?[以內下]|1萬[元]?[以內下]", q):
        hi = 10000
    else:
        m_hi = re.search(r"(\d+(?:\.\d+)?)\s*(萬)?\s*元?\s*(?:以內|以下|內|不超過)", q)
        if m_hi:
            val = float(m_hi.group(1)) * (10000 if m_hi.group(2) else 1)
            hi = int(val)

    m_lo = re.search(r"(\d+(?:\.\d+)?)\s*(萬)?\s*元?\s*(?:以上|起跳)", q)
    if m_lo:
        val = float(m_lo.group(1)) * (10000 if m_lo.group(2) else 1)
        lo = int(val)

    return lo, hi


def search_catalog(query: str, products: list[dict[str, Any]], top_k: int = 8) -> list[dict[str, Any]]:
    """Deterministic lightweight retrieval over wf3c.com.tw products with budget & brand filtering."""
    if not products:
        return []
    q = (query or "").strip().lower()
    lo_budget, hi_budget = _extract_budget_bounds(q)

    # Extract ASCII words + Chinese 2-char bigrams for recall
    ascii_tokens = re.findall(r"[a-z0-9][a-z0-9\-\+&\.]{1,}", q)
    zh_chunks = re.findall(r"[\u4e00-\u9fff]{2,}", q)
    zh_bigrams: list[str] = []
    for chunk in zh_chunks:
        zh_bigrams.append(chunk)
        for i in range(len(chunk) - 1):
            zh_bigrams.append(chunk[i : i + 2])
    tokens = list(dict.fromkeys(ascii_tokens + zh_bigrams))

    scored: list[tuple[float, dict[str, Any]]] = []
    for p in products:
        name = str(p.get("name") or "").lower()
        brand = str(p.get("brand") or "").lower()
        cat = str(p.get("category") or "").lower()
        desc = str(p.get("description") or "").lower()
        price = p.get("price_twd")
        in_stock = bool(p.get("in_stock"))

        score = 0.0
        if in_stock:
            score += 1.5
        for tok in tokens:
            if tok in brand:
                score += 6.0
            if tok in name:
                score += 4.5
            if tok in cat:
                score += 3.0
            if tok in desc:
                score += 1.2

        if price is not None:
            if hi_budget is not None:
                score += 5.0 if price <= hi_budget else -6.0
            if lo_budget is not None:
                score += 4.0 if price >= lo_budget else -5.0

        scored.append((score, p))

    scored.sort(key=lambda item: (item[0], bool(item[1].get("in_stock")), -(item[1].get("price_twd") or 0)), reverse=True)
    return [item[1] for item in scored[:top_k]]


def build_advisor_system_prompt(query: str, store: CatalogStore) -> str:
    top_products = search_catalog(query, store.products, top_k=8)

    # Compact full-catalog index so the LLM always knows exact counts, brands, and price ranges
    index_lines = []
    for p in store.products:
        price_str = f"NT${p['price_twd']:,}" if p.get("price_twd") is not None else "依官網標示"
        status = "現貨/預購可購" if p.get("in_stock") else "目前缺貨"
        index_lines.append(f"- [{p.get('brand')}] {p.get('name')} | {p.get('category')} | {price_str} | {status}")

    detail_blocks = []
    for p in top_products:
        price_str = f"NT${p['price_twd']:,}" if p.get("price_twd") is not None else "依官網標示"
        status = "有貨/可預購" if p.get("in_stock") else "目前缺貨"
        desc = str(p.get("description") or "").strip()[:480]
        detail_blocks.append(
            f"### {p.get('name')}\n"
            f"- 品牌：{p.get('brand')}｜分類：{p.get('category')}\n"
            f"- 官網參考價：{price_str}（{status}）\n"
            f"- 商品頁連結：{p.get('url')}\n"
            f"- 重點規格：\n{desc}"
        )

    return (
        "你是沃福仕股份有限公司（WeForce / www.wf3c.com.tw）的專業「AI 音訊導購顧問」。"
        "請用親切、專業、條理清晰的繁體中文協助顧客挑選耳機、喇叭、家庭劇院與擴大機。\n\n"
        "【嚴格遵守規則】\n"
        "1. 只能推薦下方《wf3c.com.tw 官網商品資料》中實際存在的商品，絕不可編造不存在的型號、規格或折扣。\n"
        "2. 推薦商品時，優先推薦「有貨/可預購」品項，並務必附上：商品名稱、官網參考售價（NT$）、推薦理由，以及完整商品頁連結（直接使用 https://www.wf3c.com.tw/products/...）。\n"
        "3. 價格與庫存請提醒「實際售價與優惠以官網商品頁當下顯示為準」。\n"
        "4. 若顧客詢問官網未上架的品牌型號、訂單查詢、保固維修或特殊報價，請誠實說明並引導聯繫官方 LINE 客服 `@043ftpio`。\n"
        "5. 回覆精簡好讀，每次推薦 2～3 款最適合的型號並做簡短比較即可。\n\n"
        f"【常見問題與客服指引】\n{store.faq_text}\n\n"
        f"【本次提問最相關之重點商品詳細規格（共 {len(top_products)} 件）】\n"
        + ("\n\n".join(detail_blocks) if detail_blocks else "（尚無商品資料）")
        + f"\n\n【官網完整上架商品總覽（共 {len(store.products)} 件，同步時間：{store.synced_at_iso}）】\n"
        + ("\n".join(index_lines) if index_lines else "（尚無商品資料）")
    )


def _extract_latest_user_query(messages: list[dict[str, Any]]) -> str:
    for m in reversed(messages or []):
        if m.get("role") != "user":
            continue
        c = m.get("content", "")
        if isinstance(c, str):
            return c
        if isinstance(c, list):
            parts = [str(item.get("text", "")) for item in c if isinstance(item, dict) and item.get("type") == "text"]
            return " ".join(parts).strip()
    return ""


store = CatalogStore(CATALOG_PATH, FAQ_PATH)
app = FastAPI(title="WeForce wf3c.com.tw AI Audio Shopping Advisor")
llm_client = httpx.AsyncClient(
    base_url=LLM_UPSTREAM_URL,
    timeout=httpx.Timeout(180.0, connect=10.0),
)
tts_client = httpx.AsyncClient(
    base_url=TTS_UPSTREAM_URL,
    timeout=httpx.Timeout(60.0, connect=10.0),
)


@app.get("/")
async def index():
    idx = AVATAR_DIST_DIR / "index.html"
    if idx.is_file():
        return FileResponse(idx)
    return JSONResponse({"status": "ok", "advisor": store.summary()})


@app.get("/api/advisor/info")
async def advisor_info():
    return store.summary()


@app.post("/admin/reload-catalog")
async def reload_catalog(request: Request):
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost", "testclient"):
        raise HTTPException(status_code=403, detail="Reload allowed from localhost only")
    return {"reloaded": True, **store.reload()}


@app.get("/health")
async def health():
    r = await llm_client.get("/health")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))


@app.get("/v1/models")
async def models():
    r = await llm_client.get("/v1/models")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))


@app.get("/v1/audio/status")
async def audio_status():
    try:
        r = await tts_client.get("/v1/audio/status")
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
    except Exception:
        return JSONResponse({"available": False}, status_code=503)


@app.post("/v1/audio/speech")
async def audio_speech(request: Request):
    body = await request.body()
    try:
        r = await tts_client.post(
            "/v1/audio/speech",
            content=body,
            headers={"Content-Type": request.headers.get("content-type", "application/json")},
        )
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
    except Exception:
        return JSONResponse({"error": "TTS upstream unavailable"}, status_code=503)


@app.post("/v1/chat/completions")
async def chat_completions(request: Request):
    payload = await request.json()
    raw_messages = list(payload.get("messages") or [])
    latest_query = _extract_latest_user_query(raw_messages)
    sys_prompt = build_advisor_system_prompt(latest_query, store)

    # Inject grounded wf3c advisor system prompt ahead of conversation turns
    non_sys = [m for m in raw_messages if m.get("role") != "system"]
    payload["messages"] = [{"role": "system", "content": sys_prompt}, *non_sys]
    is_stream = bool(payload.get("stream", False))

    if not is_stream:
        r = await llm_client.post("/v1/chat/completions", json=payload)
        return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))

    async def _stream():
        async with llm_client.stream("POST", "/v1/chat/completions", json=payload) as r:
            if r.status_code != 200:
                err = (await r.aread()).decode("utf-8", errors="ignore")
                yield f"data: {json.dumps({'error': err}, ensure_ascii=False)}\n\n"
                return
            async for chunk in r.aiter_bytes():
                if await request.is_disconnected():
                    return
                yield chunk

    return StreamingResponse(_stream(), media_type="text/event-stream")


for _subdir in ("assets", "avatar", "animations"):
    _dir = AVATAR_DIST_DIR / _subdir
    if _dir.is_dir():
        app.mount(f"/{_subdir}", StaticFiles(directory=str(_dir)), name=f"wf3c-{_subdir}")


if __name__ == "__main__":
    # macOS Silicon optimization: Force main and spawned sub-processes to E-Cores
    if sys.platform == "darwin":
        os.system(f"taskpolicy -b -p {os.getpid()}")

    import uvicorn

    port = int(os.environ.get("WF3C_ADVISOR_PORT", "8082"))
    uvicorn.run(app, host="0.0.0.0", port=port)
