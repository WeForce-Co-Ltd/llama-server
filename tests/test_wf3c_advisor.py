# 2026-12-10 Gemini CLI: Unit tests for scripts/wf3c_advisor.py (budget filter, retrieval, grounded prompt injection)
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import wf3c_advisor  # noqa: E402


SAMPLE_PRODUCTS = [
    {
        "id": "p1",
        "sku": "BOSE-OPEN-2",
        "name": "Bose Ultra II 開放式耳塞",
        "brand": "Bose",
        "category": "藍牙 / 開放式耳機",
        "price_twd": 9500,
        "availability": "InStock",
        "in_stock": True,
        "url": "https://www.wf3c.com.tw/products/bose-ultra-open-earbuds-2nd-gen",
        "description": "空間感音場與頭部追蹤，電池續航 9 小時。",
    },
    {
        "id": "p2",
        "sku": "MARSHALL-ACTON-3",
        "name": "Marshall Acton III 藍牙喇叭",
        "brand": "Marshall",
        "category": "藍牙喇叭 / 音響",
        "price_twd": 11900,
        "availability": "InStock",
        "in_stock": True,
        "url": "https://www.wf3c.com.tw/products/marshall-acton-iii",
        "description": "經典復古外觀，家用藍牙喇叭。",
    },
    {
        "id": "p3",
        "sku": "BEYER-DT990",
        "name": "beyerdynamic DT 990 Edition 有線頭戴式耳機",
        "brand": "beyerdynamic",
        "category": "頭戴 / 有線耳機",
        "price_twd": 7900,
        "availability": "OutOfStock",
        "in_stock": False,
        "url": "https://www.wf3c.com.tw/products/beyerdynamic-dt990",
        "description": "德國製造開放式監聽耳機。",
    },
]


@pytest.fixture
def advisor_client(tmp_path, monkeypatch):
    cat = tmp_path / "catalog.json"
    cat.write_text(
        json.dumps({"synced_at_iso": "2026-12-10T11:30:00+0800", "products": SAMPLE_PRODUCTS}, ensure_ascii=False),
        encoding="utf-8",
    )
    faq = tmp_path / "faq.md"
    faq.write_text("官方 LINE 客服：@043ftpio", encoding="utf-8")
    test_store = wf3c_advisor.CatalogStore(cat, faq)
    monkeypatch.setattr(wf3c_advisor, "store", test_store)
    return TestClient(wf3c_advisor.app)


def test_budget_parser_handles_chinese_and_ranges():
    assert wf3c_advisor._extract_budget_bounds("預算萬元內耳機推薦") == (None, 10000)
    assert wf3c_advisor._extract_budget_bounds("5000以下喇叭") == (None, 5000)
    assert wf3c_advisor._extract_budget_bounds("1萬到2萬的劇院") == (10000, 20000)


def test_search_catalog_ranks_matching_brand_and_budget_first():
    res = wf3c_advisor.search_catalog("預算萬元內 Bose 開放式耳機", SAMPLE_PRODUCTS, top_k=2)
    assert res[0]["id"] == "p1"
    res2 = wf3c_advisor.search_catalog("Marshall 藍牙喇叭", SAMPLE_PRODUCTS, top_k=2)
    assert res2[0]["id"] == "p2"


def test_advisor_info_endpoint_returns_catalog_summary(advisor_client):
    r = advisor_client.get("/api/advisor/info")
    assert r.status_code == 200
    data = r.json()
    assert data["mode"] == "wf3c"
    assert data["product_count"] == 3
    assert data["in_stock_count"] == 2
    assert "Bose" in data["brands"]


def test_chat_completions_injects_grounded_catalog_system_prompt(advisor_client, monkeypatch):
    captured_payload = {}

    async def fake_post(url, **kwargs):
        captured_payload.update(kwargs.get("json") or {})
        return httpx.Response(
            200,
            json={
                "id": "cmpl-wf3c",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "推薦 Bose Ultra II"}}],
            },
        )

    monkeypatch.setattr(wf3c_advisor.llm_client, "post", fake_post)
    r = advisor_client.post(
        "/v1/chat/completions",
        json={
            "model": "qwen4-35b-a3b",
            "stream": False,
            "messages": [{"role": "user", "content": "推薦萬元內開放式耳機"}],
        },
    )
    assert r.status_code == 200
    sys_msg = captured_payload["messages"][0]
    assert sys_msg["role"] == "system"
    assert "Bose Ultra II 開放式耳塞" in sys_msg["content"]
    assert "https://www.wf3c.com.tw/products/bose-ultra-open-earbuds-2nd-gen" in sys_msg["content"]
    assert "@043ftpio" in sys_msg["content"]
