"""任务书 A 12/15：`/api/llm/chat` 只认 vision 和 text，记录模型、耗时和用量。"""

import json

import httpx
import pytest

from app import routers as real_routers
from app.core.llm import LlmClient
from app.core.settings import load_settings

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


def test_default_timeout(tmp_path, monkeypatch):
    monkeypatch.delenv("LLM_TIMEOUT", raising=False)
    env = tmp_path / ".env"
    assert load_settings(env).llm_timeout == 60
    env.write_text("LLM_TIMEOUT=  # 模型接口超时秒数，缺省 60\n", "utf-8")
    assert load_settings(env).llm_timeout == 60


def test_configured_timeout(tmp_path, monkeypatch, llm_client):
    monkeypatch.setenv("LLM_TIMEOUT", "180.5")
    settings = load_settings(tmp_path / ".env")
    assert settings.llm_timeout == 180.5
    client, seen = llm_client(llm_timeout=settings.llm_timeout)
    client.post("/api/llm/chat", json=REQUEST)
    assert seen[0].extensions["timeout"]["read"] == 180.5


@pytest.mark.parametrize("value", ["0", "-1", "abc", "nan", "inf"])
def test_invalid_timeout(value, tmp_path, monkeypatch):
    monkeypatch.setenv("LLM_TIMEOUT", value)
    with pytest.raises(ValueError, match="LLM_TIMEOUT 必须是有限正数"):
        load_settings(tmp_path / ".env")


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


# ---------- C 在 #15 的复核：并发额度、网络异常记账 ----------


def _log_lines(client):
    path = client.app.state.llm.log_path
    if not path.exists():
        return []
    return [json.loads(x) for x in path.read_text("utf-8").splitlines()]


def test_budget_holds_under_concurrency(llm_client):
    import threading

    gate = threading.Event()

    def slow(request):
        gate.wait(5)
        return httpx.Response(200, json=REPLY)

    client, seen = llm_client(reply=slow, daily_budget=1)
    codes: list[int] = []

    def call():
        codes.append(client.post("/api/llm/chat", json=REQUEST).status_code)

    threads = [threading.Thread(target=call) for _ in range(4)]
    for t in threads:
        t.start()
    for _ in range(100):  # 等其余请求被拒，再放行上游
        if len(codes) == 3:
            break
        threading.Event().wait(0.05)
    gate.set()
    for t in threads:
        t.join()
    assert sorted(codes) == [200, 429, 429, 429]
    assert len(seen) == 1
    assert client.app.state.llm.budget.used() == 1


def test_timeout_is_logged_once_and_counted(llm_client):
    def timeout(request):
        raise httpx.ReadTimeout("slow", request=request)

    client, seen = llm_client(reply=timeout, daily_budget=2)
    resp = client.post("/api/llm/chat", json=REQUEST)
    assert resp.status_code == 502
    assert resp.json()["error"]["code"] == "llm_timeout"
    lines = _log_lines(client)
    assert len(lines) == 1
    record = lines[0]
    assert record["alias"] == "text" and record["model"] == "real-text"
    assert record["error"] == "timeout" and record["usage"] is None
    assert record["status"] is None and isinstance(record["ms"], int)
    assert "secret-key" not in resp.text
    assert "secret-key" not in client.app.state.llm.log_path.read_text("utf-8")
    # 超时不退额度：上游可能已经计费
    assert client.app.state.llm.budget.used() == 1


def test_connect_error_is_logged_and_refunded(llm_client):
    def refuse(request):
        raise httpx.ConnectError("refused", request=request)

    client, _ = llm_client(reply=refuse, daily_budget=1)
    for _ in range(2):  # 退回了额度，第二次仍能发出
        resp = client.post("/api/llm/chat", json=REQUEST)
        assert resp.json()["error"]["code"] == "llm_unreachable"
    lines = _log_lines(client)
    assert [x["error"] for x in lines] == ["connect", "connect"]
    assert client.app.state.llm.budget.used() == 0


def test_upstream_error_is_logged_and_counted(llm_client):
    client, _ = llm_client(
        reply=lambda req: httpx.Response(500, text="boom"), daily_budget=1
    )
    assert client.post("/api/llm/chat", json=REQUEST).status_code == 502
    assert client.post("/api/llm/chat", json=REQUEST).status_code == 429
    lines = _log_lines(client)
    assert len(lines) == 1
    assert lines[0]["status"] == 500 and lines[0]["error"] == "upstream_status"


def test_rejected_requests_do_not_use_budget(llm_client):
    client, seen = llm_client(daily_budget=1)
    assert (
        client.post("/api/llm/chat", json={**REQUEST, "model": "gpt"}).status_code
        == 422
    )
    assert client.post("/api/llm/chat", json={"model": "text"}).status_code == 422
    assert client.post("/api/llm/chat", json=REQUEST).status_code == 200
    assert len(seen) == 1


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "[::1]"])
def test_loopback_model_skips_system_proxy(host, tmp_path, monkeypatch):
    settings = load_settings(tmp_path / "empty.env")
    from dataclasses import replace

    settings = replace(
        settings,
        var_dir=tmp_path,
        llm_base_url=f"http://{host}:19381/v1",
        llm_vision_model="local",
        llm_api_key=None,
        daily_budget=None,
    )
    original = httpx.Client
    observed = []

    def capture(**kwargs):
        observed.append(kwargs.get("trust_env"))
        return original(**kwargs)

    monkeypatch.setattr(httpx, "Client", capture)
    client = LlmClient(
        settings, httpx.MockTransport(lambda _: httpx.Response(200, json=REPLY))
    )
    client.chat({"model": "vision", "messages": []})
    assert observed == [False]
