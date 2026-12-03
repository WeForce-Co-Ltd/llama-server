# 2026-12-03 Gemini CLI: Unit tests for scripts/guard_proxy.py (context-length protection & truncation notice)
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import guard_proxy  # noqa: E402


class _FakeStreamCtx:
    def __init__(self, status_code: int, lines: list[str], raw_body: bytes = b""):
        self.status_code = status_code
        self._lines = lines
        self._raw_body = raw_body

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def aread(self):
        return self._raw_body

    async def aiter_lines(self):
        for line in self._lines:
            yield line


@pytest.fixture
def client():
    return TestClient(guard_proxy.app)


def test_oversized_prompt_non_stream_blocked_before_gpu(client, monkeypatch):
    # Why: oversized Excel/PDF prompts (>29K tokens) must be intercepted cleanly with Chinese guidance instead of hitting OOM/truncation.
    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            return httpx.Response(200, json={"tokens": [1] * 35000})
        raise AssertionError("Upstream /v1/chat/completions should not be called when prompt exceeds safe limit")

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    big_text = "x" * 15000
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": big_text}],
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert "內容或附件過長" in content
    assert "35,000" in content


def test_oversized_prompt_stream_returns_valid_sse(client, monkeypatch):
    # Why: Open WebUI always uses stream=True; the guard response must emit valid SSE chunks ending with [DONE].
    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            return httpx.Response(200, json={"tokens": [1] * 31000})
        raise AssertionError("Upstream should not be called")

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": True,
        "messages": [{"role": "user", "content": "y" * 15000}],
    })
    assert resp.status_code == 200
    assert "text/event-stream" in resp.headers["content-type"]
    assert "內容或附件過長" in resp.text
    assert "data: [DONE]" in resp.text


def test_non_stream_length_truncation_appends_warning(client, monkeypatch):
    # Why: when llama-server stops with finish_reason="length", users must see why the answer stopped.
    upstream_payload = {
        "id": "cmpl-1",
        "object": "chat.completion",
        "choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": "部分回答"},
            "finish_reason": "length",
        }],
    }
    monkeypatch.setattr(
        guard_proxy.client,
        "post",
        AsyncMock(return_value=httpx.Response(200, json=upstream_payload)),
    )
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": "short prompt"}],
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert content.startswith("部分回答")
    assert "提前中斷" in content


def test_stream_length_truncation_injects_warning_chunk(client, monkeypatch):
    # Why: streaming responses hitting finish_reason="length" must inject a Chinese notice chunk before [DONE].
    c1 = json.dumps({"id": "c1", "choices": [{"index": 0, "delta": {"content": "串流內容"}, "finish_reason": None}]}, ensure_ascii=False)
    c2 = json.dumps({"id": "c1", "choices": [{"index": 0, "delta": {}, "finish_reason": "length"}]})
    fake_lines = [f"data: {c1}", "", f"data: {c2}", "", "data: [DONE]", ""]

    monkeypatch.setattr(
        guard_proxy.client,
        "stream",
        lambda method, url, **kwargs: _FakeStreamCtx(200, fake_lines),
    )
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": True,
        "messages": [{"role": "user", "content": "short"}],
    })
    assert resp.status_code == 200
    assert "串流內容" in resp.text
    assert "提前中斷" in resp.text
    assert "data: [DONE]" in resp.text


def test_normal_request_passes_through_without_warning(client, monkeypatch):
    # Why: normal responses finishing with finish_reason="stop" must not be modified.
    upstream_payload = {
        "id": "cmpl-ok",
        "object": "chat.completion",
        "choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": "正常回覆"},
            "finish_reason": "stop",
        }],
    }
    monkeypatch.setattr(
        guard_proxy.client,
        "post",
        AsyncMock(return_value=httpx.Response(200, json=upstream_payload)),
    )
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": "hello"}],
    })
    assert resp.status_code == 200
    assert resp.json()["choices"][0]["message"]["content"] == "正常回覆"
