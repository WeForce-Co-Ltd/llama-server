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
    guard_proxy.state.compact_cache.clear()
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
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 29000)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 32768)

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
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 29000)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 32768)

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
    assert "compact_enabled" in data["config"]


# 2026-12-07 Gemini CLI: Unit tests for two-stage pre-compact warning & cached auto-compact
def _make_convo(n_turns: int, body_len: int = 2000) -> list[dict]:
    msgs = [{"role": "system", "content": "You are a helpful assistant."}]
    for i in range(n_turns):
        msgs.append({"role": "user", "content": f"U{i}: " + ("a" * body_len)})
        msgs.append({"role": "assistant", "content": f"A{i}: " + ("b" * body_len)})
    return msgs


def test_pre_compact_soft_warning_appended_without_calling_summarizer(client, monkeypatch):
    # Why: between compact_warn_tokens (70%) and compact_trigger_tokens (80%), warn the user without extra latency.
    calls = []

    async def fake_post(url, **kwargs):
        calls.append(url)
        if url == "/tokenize":
            return httpx.Response(200, json={"tokens": [1] * 46500})
        return httpx.Response(200, json={
            "id": "cmpl-warn",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "一般回覆"}, "finish_reason": "stop"}],
        })

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_warn_tokens", 45500)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen4-35b-a3b",
        "stream": False,
        "messages": _make_convo(4, body_len=2000),
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert content.startswith("一般回覆")
    assert "上下文提醒" in content
    assert "46,500 / 65,536" in content
    assert calls.count("/v1/chat/completions") == 1  # No summarizer call
    assert guard_proxy.state.counters["pre_compact_warned"] == 1
    assert guard_proxy.state.counters["compacted"] == 0


def test_auto_compact_non_stream_summarizes_older_and_prepends_notice(client, monkeypatch):
    # Why: at >= compact_trigger_tokens with > keep_recent messages, compress older messages and notify user clearly.
    seen_payloads = []
    tokenize_calls = {"n": 0}

    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            tokenize_calls["n"] += 1
            # First call: original 53,500 tokens; second call after compact: 11,500 tokens
            n_toks = 53500 if tokenize_calls["n"] == 1 else 11500
            return httpx.Response(200, json={"tokens": [1] * n_toks})
        payload = kwargs["json"]
        seen_payloads.append(payload)
        if len(seen_payloads) == 1:
            return httpx.Response(200, json={
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "• 結論：已確認料號 A-100"}, "finish_reason": "stop"}],
            })
        return httpx.Response(200, json={
            "id": "cmpl-after-compact",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "正式回答內容"}, "finish_reason": "stop"}],
        })

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_keep_recent", 6)

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen4-35b-a3b",
        "stream": False,
        "messages": _make_convo(5, body_len=2000),  # 10 convo msgs -> 4 older + 6 recent
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert "已自動壓縮早期對話" in content
    assert "4 則" in content
    assert "53,500 → 11,500" in content
    assert content.endswith("正式回答內容")
    # Second upstream call must have 1 original system + 1 summary system + 6 recent = 8 messages
    assert len(seen_payloads) == 2
    assert len(seen_payloads[1]["messages"]) == 8
    assert "料號 A-100" in seen_payloads[1]["messages"][1]["content"]
    assert guard_proxy.state.counters["compacted"] == 1


def test_auto_compact_stream_yields_notice_chunk_before_answer(client, monkeypatch):
    # Why: in SSE streaming mode, emit the compact notice immediately before model answer chunks.
    tokenize_calls = {"n": 0}

    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            tokenize_calls["n"] += 1
            return httpx.Response(200, json={"tokens": [1] * (54000 if tokenize_calls["n"] == 1 else 10000)})
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "• 壓縮摘要"}, "finish_reason": "stop"}],
        })

    c1 = json.dumps({"id": "c1", "choices": [{"index": 0, "delta": {"content": "串流正式回答"}, "finish_reason": None}]}, ensure_ascii=False)
    c2 = json.dumps({"id": "c1", "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setattr(guard_proxy.client, "stream", lambda method, url, **kwargs: _FakeStreamCtx(200, [f"data: {c1}", "", f"data: {c2}", "", "data: [DONE]", ""]))
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_keep_recent", 6)

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen4-35b-a3b",
        "stream": True,
        "messages": _make_convo(5, body_len=2000),
    })
    assert resp.status_code == 200
    assert resp.text.index("已自動壓縮早期對話") < resp.text.index("串流正式回答")
    assert "data: [DONE]" in resp.text


def test_auto_compact_lru_cache_hits_on_same_prefix(client, monkeypatch):
    # Why: Open WebUI resends full history every turn; LRU cache prevents re-summarizing the same older prefix.
    summarizer_calls = {"n": 0}

    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            text = kwargs["json"]["content"]
            return httpx.Response(200, json={"tokens": [1] * (53000 if "早期對話摘要" not in text else 12000)})
        payload = kwargs["json"]
        if payload["messages"][0]["content"] == guard_proxy.COMPACT_SYSTEM_PROMPT:
            summarizer_calls["n"] += 1
            return httpx.Response(200, json={
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "• 快取摘要"}, "finish_reason": "stop"}],
            })
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}],
        })

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_keep_recent", 6)

    msgs = _make_convo(5, body_len=2000)
    r1 = client.post("/v1/chat/completions", json={"model": "qwen4-35b-a3b", "stream": False, "messages": msgs})
    r2 = client.post("/v1/chat/completions", json={"model": "qwen4-35b-a3b", "stream": False, "messages": msgs})
    assert r1.status_code == 200 and r2.status_code == 200
    assert summarizer_calls["n"] == 1
    assert guard_proxy.state.counters["compact_cache_hits"] == 1


def test_auto_compact_strips_base64_images_in_older_but_keeps_recent_images(client, monkeypatch):
    # Why: never send old base64 images into summarizer, while preserving recent images untouched.
    summarizer_input = []
    final_messages = []

    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            text = kwargs["json"]["content"]
            return httpx.Response(200, json={"tokens": [1] * (53000 if "早期對話摘要" not in text else 12000)})
        payload = kwargs["json"]
        if payload["messages"][0]["content"] == guard_proxy.COMPACT_SYSTEM_PROMPT:
            summarizer_input.append(payload["messages"][1]["content"])
            return httpx.Response(200, json={
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "• 含圖片摘要"}, "finish_reason": "stop"}],
            })
        final_messages.append(payload["messages"])
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}],
        })

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_keep_recent", 6)

    msgs = _make_convo(5, body_len=2000)
    msgs[1] = {
        "role": "user",
        "content": [
            {"type": "text", "text": "舊圖問題 " + ("x" * 2000)},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,OLD_B64_DATA"}},
        ],
    }
    msgs[-1] = {
        "role": "user",
        "content": [
            {"type": "text", "text": "新圖問題"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,RECENT_B64_DATA"}},
        ],
    }
    resp = client.post("/v1/chat/completions", json={"model": "qwen4-35b-a3b", "stream": False, "messages": msgs})
    assert resp.status_code == 200
    assert "[早期上傳圖片]" in summarizer_input[0]
    assert "OLD_B64_DATA" not in summarizer_input[0]
    assert "RECENT_B64_DATA" in json.dumps(final_messages[0])


def test_auto_compact_fallback_when_summarizer_fails(client, monkeypatch):
    # Why: fail-safe — if summarizer times out or errors, gracefully drop older turns and still answer.
    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            text = kwargs["json"]["content"]
            return httpx.Response(200, json={"tokens": [1] * (53000 if "早期對話摘要" not in text else 12000)})
        payload = kwargs["json"]
        if payload["messages"][0]["content"] == guard_proxy.COMPACT_SYSTEM_PROMPT:
            raise httpx.ReadTimeout("summarizer timed out")
        return httpx.Response(200, json={
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "降級後正常回答"}, "finish_reason": "stop"}],
        })

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_keep_recent", 6)

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen4-35b-a3b",
        "stream": False,
        "messages": _make_convo(5, body_len=2000),
    })
    assert resp.status_code == 200
    content = resp.json()["choices"][0]["message"]["content"]
    assert "摘要降級模式" in content
    assert content.endswith("降級後正常回答")
    assert guard_proxy.state.counters["compact_fallbacks"] == 1


def test_single_huge_message_not_compacted_still_blocked(client, monkeypatch):
    # Why: a single huge Excel/PDF upload has no older history to compact and must still be blocked cleanly.
    async def fake_post(url, **kwargs):
        if url == "/tokenize":
            return httpx.Response(200, json={"tokens": [1] * 62000})
        raise AssertionError("Upstream should not be called for single oversized message")

    monkeypatch.setattr(guard_proxy.client, "post", fake_post)
    monkeypatch.setitem(guard_proxy.CONFIG, "max_ctx_tokens", 65536)
    monkeypatch.setitem(guard_proxy.CONFIG, "safe_prompt_tokens", 58000)
    monkeypatch.setitem(guard_proxy.CONFIG, "compact_trigger_tokens", 52000)

    resp = client.post("/v1/chat/completions", json={
        "model": "qwen4-35b-a3b",
        "stream": False,
        "messages": [{"role": "user", "content": "z" * 20000}],
    })
    assert resp.status_code == 200
    assert "內容或附件過長" in resp.json()["choices"][0]["message"]["content"]
    assert guard_proxy.state.counters["compacted"] == 0
    assert guard_proxy.state.counters["blocked_too_long"] == 1


# 2026-12-10 Gemini CLI: Unit tests for Wave 2 offline CPU TTS endpoints (privacy, markdown cleaning, graceful 503).
def test_tts_clean_text_strips_markdown_and_urls():
    raw = "### 結論\n請看 **重點** [文件](https://example.com) 與 `code` ```python\nprint(1)\n```"
    cleaned = guard_proxy._clean_tts_text(raw)
    assert "###" not in cleaned
    assert "**" not in cleaned
    assert "https://" not in cleaned
    assert "print(1)" not in cleaned
    assert "結論" in cleaned and "重點" in cleaned and "文件" in cleaned


def test_audio_speech_returns_wav_and_never_logs_text(client, monkeypatch):
    captured: list[str] = []

    class _ListHandler(logging.Handler):
        def emit(self, record):
            captured.append(record.getMessage())

    handler = _ListHandler()
    guard_proxy.logger.addHandler(handler)
    try:
        fake_wav = guard_proxy._encode_pcm_wav([0.0, 0.25, -0.25, 0.0], 22050)
        monkeypatch.setattr(guard_proxy, "_synthesize_wav_sync", lambda text, speed=1.0: fake_wav)
        secret_text = "機密營收數字987654321"
        resp = client.post("/v1/audio/speech", json={"input": secret_text, "speed": 1.0})
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("audio/wav")
        assert resp.content[:4] == b"RIFF"
        assert all(secret_text not in line for line in captured)
    finally:
        guard_proxy.logger.removeHandler(handler)


def test_audio_speech_returns_503_when_engine_unavailable(client, monkeypatch):
    def _fail(text, speed=1.0):
        raise RuntimeError("Offline TTS engine unavailable")

    monkeypatch.setattr(guard_proxy, "_synthesize_wav_sync", _fail)
    resp = client.post("/v1/audio/speech", json={"input": "你好"})
    assert resp.status_code == 503
    assert "unavailable" in resp.json()["error"].lower()


def test_audio_speech_rejects_empty_input(client):
    resp = client.post("/v1/audio/speech", json={"input": "   "})
    assert resp.status_code == 400
