"""任务书 A 12/14 上半段的验收项：健康检查、路由自动加载、访问码、错误格式。"""

import json

import pytest
from fastapi.staticfiles import StaticFiles

from app import routers as real_routers
from app.core.settings import ROOT, load_settings


def test_health(make_client):
    resp = make_client(routers=real_routers).get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["version"] == "0.1.0"
    assert "health" in body["routers"]


def test_routers_autoload(make_client):
    client = make_client()
    loaded = client.app.state.routers
    assert loaded == ["echo"], "只加载导出了 router、且不以下划线开头的文件"
    assert client.post("/api/echo", json={"n": 3}).json() == {"n": 3}
    assert client.get("/api/hidden").status_code == 404


def test_access_code_blocks_writes(make_client):
    client = make_client(access_code="secret")
    resp = client.post("/api/echo", json={"n": 1})
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "unauthorized"
    wrong = client.post("/api/echo", json={"n": 1}, headers={"X-Access-Code": "x"})
    assert wrong.status_code == 401
    ok = client.post("/api/echo", json={"n": 1}, headers={"X-Access-Code": "secret"})
    assert ok.status_code == 200


def test_access_code_allows_get(make_client):
    client = make_client(routers=real_routers, access_code="secret")
    assert client.get("/api/health").status_code == 200


def test_no_access_code_means_open(client):
    assert client.post("/api/echo", json={"n": 1}).status_code == 200


def _assert_error(resp, status, code):
    assert resp.status_code == status
    body = resp.json()
    assert set(body) == {"error"}
    assert body["error"]["code"] == code
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]


def test_error_format_api_error(client):
    _assert_error(client.get("/api/fail"), 409, "conflict")


def test_error_format_not_found(client):
    _assert_error(client.get("/api/nope"), 404, "not_found")


def test_error_format_validation(client):
    _assert_error(client.post("/api/echo", json={"n": "x"}), 422, "invalid_input")


def test_error_format_crash(client):
    _assert_error(client.get("/api/crash"), 500, "internal")


def test_files_served(client):
    url = client.app.state.storage.save("cells/an_test.png", b"\x89PNG")
    assert url == "/files/cells/an_test.png"
    resp = client.get(url)
    assert resp.status_code == 200
    assert resp.content == b"\x89PNG"


@pytest.mark.parametrize("folder", ["uploads", "UpLoAdS"])
def test_historical_uploads_are_private_and_unchanged(make_client, folder):
    api = make_client(access_code="secret")
    storage = api.app.state.storage
    original = f"{folder}/photo.png"
    storage.save(original, b"private")
    for url in [
        f"/files/{original}",
        "/files/uploads/photo.png",
        "/files/%75ploads/photo.png",
        "/files/uploads%5Cphoto.png",
        "/files/uploads./photo.png",
    ]:
        _assert_error(api.get(url), 404, "not_found")
        assert api.head(url, headers={"X-Access-Code": "secret"}).status_code == 404
    assert storage.path_for(original).read_bytes() == b"private"


def test_public_alias_cannot_serve_historical_upload(client, monkeypatch):
    storage = client.app.state.storage
    storage.save("UPLOADS/photo.png", b"private")
    target = storage.path_for("UPLOADS/photo.png")
    # 模拟静态文件解析后的实际目标，不要求 Windows 具有创建符号链接的权限。
    monkeypatch.setattr(
        StaticFiles, "lookup_path", lambda self, path: (str(target), target.stat())
    )
    _assert_error(client.get("/files/work/alias.png"), 404, "not_found")


@pytest.mark.parametrize(
    "name",
    [
        "work/an_1.png",
        "motifs/an_1/m1-mask.png",
        "refs/met-7.jpg",
        "curated/1.jpg",
        "uploads-preview/example.png",
    ],
)
def test_public_files_unchanged(client, name):
    url = client.app.state.storage.save(name, b"public")
    assert client.get(url).content == b"public"
    assert client.head(url).status_code == 200


def test_storage_rejects_escape(client):
    storage = client.app.state.storage
    for bad in ["../x.png", "a/../../x.png", "", "/etc/passwd"]:
        try:
            storage.path_for(bad)
        except Exception as exc:
            assert getattr(exc, "code", None) == "bad_path"
        else:
            raise AssertionError(f"应当拒绝 {bad!r}")


def test_settings_blank_values_are_none(tmp_path, monkeypatch):
    for name in ("ACCESS_CODE", "LLM_BASE_URL", "DAILY_BUDGET", "VAR_DIR"):
        monkeypatch.delenv(name, raising=False)
    env = tmp_path / ".env"
    env.write_text(
        "LLM_BASE_URL=          # 注释\nACCESS_CODE=\nDAILY_BUDGET=20\n", "utf-8"
    )
    s = load_settings(env)
    assert s.llm_base_url is None
    assert s.access_code is None
    assert s.daily_budget == 20
    assert s.var_dir == ROOT / "var"


def test_env_example_keys_known():
    """`.env.example` 里的键都被设置读取或明确留给别人。"""
    keys = {
        line.split("=", 1)[0].strip()
        for line in (ROOT / ".env.example").read_text("utf-8").splitlines()
        if "=" in line and not line.lstrip().startswith("#")
    }
    handled = {
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_VISION_MODEL",
        "LLM_TEXT_MODEL",
        "LLM_TIMEOUT",
        "RECOGNIZE_UPSTREAM",
        "RECOGNIZE_TOKEN",
        "RECOGNIZE_TIMEOUT",
        "RECOGNIZE_REVISION",
        "ACCESS_CODE",
        "DAILY_BUDGET",
    }
    later = {"IMAGE_API_PROVIDER", "IMAGE_API_KEY", "VITE_API_BASE"}
    assert keys <= handled | later, json.dumps(sorted(keys - handled - later))
