"""任务书 A 12/15：`/api/llm/chat` 只认 vision 和 text，记录模型、耗时和用量。"""

import json

import httpx
import pytest

from app import routers as real_routers
from app.core.llm import LlmClient

CONFIGURED = dict(
    llm_base_url="https://llm.example/v1",
    llm_api_key="secret-key",
    llm_vision_model="real-vision",
    llm_text_model="real-text",
)
REPLY = {
    "model": "real-text",
    "choices": [{"message": {"role": "assistant", "content": "{}"}}],
    "usage": {"prompt_tokens": 5, "completion_tokens": 2, "total_tokens": 7},
}
REQUEST = {
    "model": "text",
    "messages": [{"role": "user", "content": "你好"}],
    "response_format": {"type": "json_object"},
}


@pytest.fixture
def llm_client(make_client):
    """返回 (client, seen)。上游用 MockTransport 模拟，可通过 reply 改返回。"""

    def _make(reply=lambda req: httpx.Response(200, json=REPLY), **overrides):
        client = make_client(routers=real_routers, **{**CONFIGURED, **overrides})
        seen: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            return reply(request)

        settings = client.app.state.settings
        client.app.state.llm = LlmClient(settings, httpx.MockTransport(handler))
        return client, seen

    return _make


def test_chat_proxies_and_logs(llm_client):
    client, seen = llm_client()
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 200
    assert resp.json() == REPLY
    sent = json.loads(seen[0].content)
    assert sent["model"] == "real-text"
    assert sent["messages"] == REQUEST["messages"]
    assert sent["response_format"] == {"type": "json_object"}
    assert seen[0].headers["authorization"] == "Bearer secret-key"
    log = client.app.state.llm.log_path.read_text("utf-8").strip().splitlines()
    record = json.loads(log[-1])
    assert record["alias"] == "text" and record["model"] == "real-text"
    assert record["usage"]["total_tokens"] == 7
    assert isinstance(record["ms"], int)


def test_vision_alias(llm_client):
    client, seen = llm_client()
    resp = client.post("/api/llm/chat", json={**REQUEST, "model": "vision"})
    assert resp.status_code == 200
    assert json.loads(seen[0].content)["model"] == "real-vision"


def test_api_key_not_leaked(llm_client):
    client, _ = llm_client()
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert "secret-key" not in resp.text
    log = client.app.state.llm.log_path.read_text("utf-8")
    assert "secret-key" not in log


@pytest.mark.parametrize("model", ["gpt-4o", "real-text", "", None, 1])
def test_rejects_other_model_names(llm_client, model):
    client, seen = llm_client()
    resp = client.post("/api/llm/chat", json={**REQUEST, "model": model})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "bad_model"
    assert seen == []


@pytest.mark.parametrize(
    "body",
    [
        {"model": "text"},
        {"model": "text", "messages": []},
        {"model": "text", "messages": "你好"},
        {"model": "text", "messages": ["你好"]},
    ],
)
def test_rejects_bad_messages(llm_client, body):
    client, seen = llm_client()
    resp = client.post("/api/llm/chat", json=body)
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_input"
    assert seen == []


@pytest.mark.parametrize("raw", ["[1, 2]", '"text"', "不是 JSON"])
def test_rejects_non_object_body(llm_client, raw):
    client, seen = llm_client()
    resp = client.post(
        "/api/llm/chat",
        content=raw.encode(),
        headers={"Content-Type": "application/json"},
    )
    assert resp.status_code == 422
    assert "error" in resp.json()
    assert seen == []


def test_rejects_stream(llm_client):
    client, seen = llm_client()
    resp = client.post("/api/llm/chat", json={**REQUEST, "stream": True})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "stream_unsupported"
    assert seen == []


def test_not_configured(make_client):
    client = make_client(routers=real_routers)
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "llm_not_configured"


def test_access_code_required(llm_client):
    client, seen = llm_client(access_code="open-sesame")
    assert client.post("/api/llm/chat", json=REQUEST).status_code == 401
    ok = client.post(
        "/api/llm/chat", json=REQUEST, headers={"X-Access-Code": "open-sesame"}
    )
    assert ok.status_code == 200
    assert len(seen) == 1


def test_daily_budget(llm_client):
    client, seen = llm_client(daily_budget=1)
    assert client.post("/api/llm/chat", json=REQUEST).status_code == 200
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 429
    assert resp.json()["error"]["code"] == "budget_exhausted"
    assert len(seen) == 1


def test_upstream_error(llm_client):
    client, _ = llm_client(reply=lambda req: httpx.Response(500, text="boom"))
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "llm_error"


def test_upstream_unreachable(llm_client):
    def refuse(request):
        raise httpx.ConnectError("refused", request=request)

    client, _ = llm_client(reply=refuse)
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "llm_unreachable"


@pytest.mark.parametrize(
    "reply",
    [
        lambda req: httpx.Response(200, text="<html>gateway</html>"),
        lambda req: httpx.Response(200, json=["not", "an", "object"]),
    ],
)
def test_upstream_bad_response(llm_client, reply):
    client, _ = llm_client(reply=reply)
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "llm_bad_response"


def _ping_client(tmp_path, reply, **overrides):
    from app.core.settings import Settings

    settings = Settings(var_dir=tmp_path, **{**CONFIGURED, **overrides})
    return LlmClient(settings, httpx.MockTransport(reply))


def test_ping_ok(tmp_path):
    from app.ping import ping

    lines = []
    client = _ping_client(tmp_path, lambda req: httpx.Response(200, json=REPLY))
    assert ping(client, out=lines.append) is True
    assert [line[:6] for line in lines] == ["✓ visi", "✓ text"]
    assert "real-vision" in lines[0] and "real-text" in lines[1]


def test_ping_reports_failures(tmp_path):
    from app.ping import ping

    lines = []
    client = _ping_client(tmp_path, lambda req: httpx.Response(401, text="no"))
    assert ping(client, out=lines.append) is False
    assert all(line.startswith("✗") and "llm_error" in line for line in lines)


def test_ping_not_configured(tmp_path):
    from app.core.settings import Settings
    from app.ping import ping

    lines = []
    assert ping(LlmClient(Settings(var_dir=tmp_path)), out=lines.append) is False
    assert "llm_not_configured" in lines[0]
