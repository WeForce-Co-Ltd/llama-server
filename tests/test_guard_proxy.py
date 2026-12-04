# 2026-12-04 Gemini CLI: Unit tests for scripts/guard_proxy.py (config, guard, metrics privacy, drain, cancellation)
import json
import logging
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
    guard_proxy.state.draining = False
    guard_proxy.state.in_flight = 0
    for k in guard_proxy.state.counters:
        guard_proxy.state.counters[k] = 0
    return TestClient(guard_proxy.app)


def test_load_config_reads_yaml(tmp_path):
    # Why: thresholds must be configurable via YAML rather than hardcoded.
    cfg_file = tmp_path / "guard_config.yaml"
    cfg_file.write_text("safe_prompt_tokens: 25000\nmax_in_flight: 6\n", encoding="utf-8")
    loaded = guard_proxy.load_config(cfg_file)
    assert loaded["safe_prompt_tokens"] == 25000
    assert loaded["max_in_flight"] == 6
    assert loaded["max_ctx_tokens"] == 32768


def test_oversized_prompt_non_stream_blocked_before_gpu(client, monkeypatch):
    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            return httpx.Response(200, json={"tokens": [1] * 35000})
        raise AssertionError("Upstream /v1/chat/completions should not be called when prompt exceeds safe limit")

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": "x" * 15000}],
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert "內容或附件過長" in content
    assert "35,000" in content
    assert guard_proxy.state.counters["blocked_too_long"] == 1


def test_oversized_prompt_stream_returns_valid_sse(client, monkeypatch):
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
    assert guard_proxy.state.counters["truncated"] == 1


def test_stream_length_truncation_injects_warning_chunk(client, monkeypatch):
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
    assert guard_proxy.state.in_flight == 0


def test_normal_request_passes_through_without_warning_and_no_prompt_logged(client, monkeypatch):
    # Why: privacy requirement — structured JSON logs must never contain raw prompt or completion text.
    captured_logs: list[str] = []

    class _ListHandler(logging.Handler):
        def emit(self, record):
            captured_logs.append(record.getMessage())

    handler = _ListHandler()
    guard_proxy.logger.addHandler(handler)
    try:
        secret_prompt = "CONFIDENTIAL_SALARY_999999"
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
            "messages": [{"role": "user", "content": secret_prompt}],
        })
        assert resp.status_code == 200
        assert resp.json()["choices"][0]["message"]["content"] == "正常回覆"
        assert len(captured_logs) == 1
        assert secret_prompt not in captured_logs[0]
        assert "正常回覆" not in captured_logs[0]
        parsed = json.loads(captured_logs[0])
        assert parsed["outcome"] == "ok"
        assert parsed["model"] == "qwen3-8b"
    finally:
        guard_proxy.logger.removeHandler(handler)


def test_drain_mode_blocks_new_requests_until_ready(client):
    # Why: during model switching, new requests must get a clear Chinese notice instead of hitting a restarting backend.
    r_drain = client.post("/admin/drain")
    assert r_drain.status_code == 200
    assert r_drain.json()["draining"] is True

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": "hello"}],
    })
    assert resp.status_code == 200
    assert "模型切換中" in resp.json()["choices"][0]["message"]["content"]
    assert guard_proxy.state.counters["draining_rejected"] == 1

    r_ready = client.post("/admin/ready")
    assert r_ready.status_code == 200
    assert r_ready.json()["draining"] is False


def test_overloaded_in_flight_limit_rejects_cleanly(client):
    # Why: cap excessive concurrent requests instead of queueing 100 doomed requests on a 3-slot desktop GPU.
    guard_proxy.state.in_flight = guard_proxy.CONFIG["max_in_flight"]
    resp = client.post("/v1/chat/completions", json={
        "model": "qwen3-8b",
        "stream": False,
        "messages": [{"role": "user", "content": "hello"}],
    })
    assert resp.status_code == 200
    assert "使用人數較多" in resp.json()["choices"][0]["message"]["content"]
    assert guard_proxy.state.counters["overloaded_rejected"] == 1


def test_admin_metrics_endpoint_returns_structured_snapshot(client):
    resp = client.get("/admin/metrics")
    assert resp.status_code == 200
    data = resp.json()
    assert "draining" in data
    assert "in_flight" in data
    assert "counters" in data
    assert "config" in data
    assert "hardware" in data
