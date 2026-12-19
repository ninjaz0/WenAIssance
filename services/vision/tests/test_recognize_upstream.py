"""用独立 FastAPI 应用验证转发边界，不加载真实权重或访问外网。"""

import json
from contextlib import contextmanager
from dataclasses import replace

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import routers
from app.core import upstream
from app.core.cache import HIT_WARNING, ResultCache, make_key
from app.core.contracts import contract_errors
from app.core.settings import ROOT, Settings, load_settings
from app.routers import recognize as route
from app.vision import recognition
from app.vision.imageio import decode, to_work

PATH = "/api/recognize"
ORIGIN = "https://worker.example"
TOKEN = "private-machine-test"
SOURCE = {"id": "met:69767", "title": "不得转发的说明"}
ROI = {"type": "quad", "points": [[1, 4], [154, 2], [172, 95], [6, 99]]}


@pytest.fixture
def photo():
    img = np.random.default_rng(10).integers(256, size=(120, 180, 3), dtype=np.uint8)
    return cv2.imencode(".jpg", img)[1].tobytes() + b"PRIVATE METADATA"


@pytest.fixture
def sample():
    return json.loads(
        (ROOT / "contracts/fixtures/recognition/met-69767.json").read_bytes()
    )


@pytest.fixture
def client(make_client):
    return make_client(
        routers=routers,
        recognize_upstream=ORIGIN,
        recognize_token=TOKEN,
        recognize_timeout=3.5,
        access_code="public-demo",
        daily_budget=1,
        llm_api_key="main-only",
    )


def post(client, raw, roi=ROI, source=SOURCE):
    data = {k: json.dumps(v) for k, v in (("roi", roi), ("source", source)) if v}
    return client.post(
        PATH,
        data=data,
        files={"file": ("private.jpg", raw)},
        headers={"X-Access-Code": "public-demo"},
    )


def respond(monkeypatch, handler):
    @contextmanager
    def stream(method, url, **kw):
        assert method == "POST" and str(url) == ORIGIN + PATH
        assert not kw["follow_redirects"] and not kw["trust_env"]
        assert kw["timeout"] == 3.5
        yield handler(kw["headers"], kw["content"])

    monkeypatch.setattr(httpx, "stream", stream)


def test_full_roundtrip_worker_gets_only_work_image(
    client, photo, tmp_path, monkeypatch
):
    worker = route.create_worker(
        Settings(
            var_dir=tmp_path / "private",
            recognize_token=TOKEN,
            llm_base_url="https://model.example",
            llm_vision_model="vision-1",
        )
    )
    requests = []
    expected = to_work(decode(photo), ROI)[0]

    def retrieve(work, folder, version, exclude):
        assert exclude == [SOURCE["id"]]
        assert np.array_equal(work, expected)
        return [recognition.reference(recognition.embed.load_manifest()[1], 0.81)]

    def reply(_):
        data = {
            "motifs": [{"kb": "dragon", "confidence": 0.9}],
            "rationale": "按行重复",
            "composition": "wallpaper",
            "out_of_taxonomy": False,
        }
        return {"choices": [{"message": {"content": json.dumps(data)}}]}

    monkeypatch.setattr(recognition, "retrieve", retrieve)
    monkeypatch.setattr(worker.state.llm, "chat", reply)
    with TestClient(worker) as private:
        assert private.get("/api/health").status_code == 404
        assert private.post("/api/llm/chat").status_code == 404

        def transfer(headers, raw):
            requests.append(raw)
            assert headers == {
                "Authorization": f"Bearer {TOKEN}",
                "Content-Type": "image/png",
                "X-Exclude-Source": "met:69767",
            }
            assert b"PRIVATE METADATA" not in raw
            assert np.array_equal(decode(raw), expected)
            response = private.post(PATH, headers=headers, content=raw)
            assert response.json()["kb_cards"] == []
            return response

        respond(monkeypatch, transfer)
        assert client.post(PATH).status_code == 401
        first = post(client, photo)
        assert first.status_code == 200, first.text
        result = first.json()
        assert not contract_errors("recognition", result)
        assert result["model"]["name"] == "vision-1"
        assert result["similar"][0]["image"].startswith("https://")
        assert HIT_WARNING in post(client, photo).json()["warnings"]
        assert post(client, photo, roi=None).status_code == 429
        assert len(requests) == 1
    assert not (tmp_path / "private" / "files").exists()
    assert not (tmp_path / "private" / "cache").exists()


def test_worker_refuses_missing_or_wrong_token_and_bad_image(tmp_path):
    with pytest.raises(ValueError, match="RECOGNIZE_TOKEN"):
        route.create_worker(Settings(var_dir=tmp_path))
    with TestClient(
        route.create_worker(Settings(var_dir=tmp_path, recognize_token=TOKEN))
    ) as worker:
        for header in ("", "Bearer public-demo", "Bearer wrong"):
            assert (
                worker.post(PATH, headers={"Authorization": header}).status_code == 401
            )
        headers = {"Authorization": f"Bearer {TOKEN}"}
        assert worker.post(PATH, headers=headers, content=b"bad").status_code == 422
        assert (
            worker.post(
                PATH, headers=headers, content=b"x" * (8 * 1024**2 + 1)
            ).status_code
            == 413
        )


@pytest.mark.parametrize("outside", [True, False])
def test_only_local_kb_and_manifest_authorize_output(
    client, photo, sample, monkeypatch, outside
):
    entries = route.knowledge_base()
    next(r for r in entries if r["id"] == "dragon")["verified"]["status"] = "verified"
    monkeypatch.setattr(route, "knowledge_base", lambda: entries)
    sample["kb_cards"] = [] if outside else ["ruyi-cloud"]
    sample["out_of_taxonomy"] = outside
    sample["similar"][0]["image"] = "/files/private.jpg"
    sample["similar"][0]["source"]["title"] = "伪造出处"
    sample["rationale"] = "明代，寓意吉祥。"
    sample["warnings"] = ["未经核实"]
    respond(monkeypatch, lambda *_: httpx.Response(200, json=sample))
    result = post(client, photo).json()
    assert result["kb_cards"] == ([] if outside else ["dragon"])
    assert result["warnings"] == []
    assert result["rationale"] == recognition.NO_EVIDENCE
    assert result["similar"][0]["image"].startswith("https://")
    assert result["similar"][0]["source"]["title"] != "伪造出处"
    assert result["period_distribution"] == recognition.period_distribution(
        result["similar"]
    )


@pytest.mark.parametrize(
    "failure",
    [
        "timeout",
        "connect",
        "401",
        "302",
        "invalid",
        "unknown",
        "excluded",
        "outside_cards",
    ],
)
def test_failure_does_not_break_analysis_or_write_cache(
    client, photo, sample, monkeypatch, failure
):
    def fail(*_):
        if failure == "timeout":
            raise httpx.ReadTimeout("timeout")
        if failure == "connect":
            raise httpx.ConnectError("connect")
        if failure in {"401", "302"}:
            return httpx.Response(int(failure), text=TOKEN)
        if failure == "unknown":
            sample["motifs"][0]["kb"] = "other"
        if failure == "excluded":
            sample["similar"][0]["source"]["id"] = SOURCE["id"]
        if failure == "outside_cards":
            sample.update(out_of_taxonomy=True, kb_cards=["dragon"])
        return httpx.Response(200, json={} if failure == "invalid" else sample)

    respond(monkeypatch, fail)
    response = post(client, photo)
    assert response.status_code == 503
    assert TOKEN not in response.text
    assert client.app.state.llm.budget.used() == (0 if failure == "connect" else 1)
    assert not (client.app.state.settings.var_dir / "cache/recognize").exists()
    assert (
        client.post(
            "/api/analyze",
            files={"file": ("x.jpg", photo)},
            headers={"X-Access-Code": "public-demo"},
        ).status_code
        == 200
    )


def test_imported_cache_before_remote_does_not_spend_budget(
    client, photo, sample, monkeypatch
):
    state = client.app.state
    folder = state.settings.var_dir
    sample["warnings"] = []
    params = route.cache_params(folder / "refs", ROI, SOURCE)
    key = make_key(photo, params, kind="recognize")
    ResultCache(folder, "recognize", state.storage).put(key, sample)
    respond(monkeypatch, lambda *_: httpx.Response(503))
    assert post(client, photo).json()["warnings"] == [HIT_WARNING]
    assert state.llm.budget.used() == 0
    assert post(client, photo, source=None).status_code == 503


def test_remote_setting_isolated_and_warmup_skipped(client, tmp_path, monkeypatch):
    env = tmp_path / "settings.env"
    env.write_text(
        "RECOGNIZE_UPSTREAM=https://worker.example\nRECOGNIZE_TIMEOUT=4.5\nRECOGNIZE_REVISION=index-2\n",
        encoding="utf-8",
    )
    for name in ("RECOGNIZE_UPSTREAM", "RECOGNIZE_TIMEOUT", "RECOGNIZE_REVISION"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("RECOGNIZE_TOKEN", TOKEN)
    settings = load_settings(env)
    assert (
        settings.recognize_revision == "index-2" and settings.recognize_timeout == 4.5
    )
    assert TOKEN not in repr(settings)
    assert str(upstream.endpoint(settings)) == ORIGIN + PATH
    for url in [
        "http://public.example",
        "https://secret@worker.example",
        "file:///x",
        "https://worker.example?key=secret",
    ]:
        with pytest.raises(upstream.ApiError):
            upstream.endpoint(replace(settings, recognize_upstream=url))
    with pytest.raises(upstream.ApiError):
        upstream.endpoint(replace(settings, recognize_token=None))
    monkeypatch.setenv("RECOGNIZE_TIMEOUT", "nan")
    with pytest.raises(ValueError, match="RECOGNIZE_TIMEOUT"):
        load_settings(env)
    state = client.app.state
    state.settings = replace(state.settings, llm_base_url=ORIGIN, llm_vision_model="a")
    (state.settings.var_dir / "refs").mkdir()
    monkeypatch.setattr(
        recognition, "collection", lambda *_: pytest.fail("主服务不应预热索引")
    )
    with client:
        assert client.get("/api/health").status_code == 200
