"""本机 HTTP 替身验证真实 multipart 请求，不依赖密钥或付费服务。"""

import base64
import json
import struct
import threading
import time
import xml.etree.ElementTree as ET
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import numpy as np
import pytest

from app import routers
from app.core import image
from app.core.settings import ROOT, load_settings
from app.vision.analyze import _ops_out, png
from app.vision.image_edit import average, pixel_group
from app.vision.symmetry import wallpaper, rotation
from tests.test_symmetry import GROUPS, cell_for

FIXTURES = ROOT / "contracts/fixtures/analysis"
MODEL = "gpt-image-2.6-flare"
REQUEST = {
    "analysis_id": "an_met69767",
    "mode": "cleanup",
    "consent": True,
    "model": MODEL,
}
EDIT = "/api/image/edit"
OPTIONS = "/api/image/options/an_met69767"
SOURCE = (FIXTURES / "met-69767-cell.png").read_bytes()
OUTPUT = np.random.default_rng(1).integers(0, 256, (100, 140, 3), np.uint8)


def reply(data):
    return json.dumps(
        {
            "data": [{"b64_json": base64.b64encode(data).decode()}],
            "usage": {"total_tokens": 15, "extra": "private-text"},
        }
    ).encode()


@pytest.fixture
def upstream(monkeypatch):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            self.server.seen.append((self.path, self.headers, raw))
            if self.server.delay:
                time.sleep(self.server.delay)
                return
            self.send_response(self.server.status)
            self.send_header("Location", image.ENDPOINT + "/redirect")
            self.end_headers()
            self.wfile.write(self.server.body)

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        monkeypatch.setattr(
            image, "ENDPOINT", f"http://127.0.0.1:{server.server_port}/v1/images/edits"
        )
        server.status = 200
        server.delay = 0
        server.body = reply(png(OUTPUT))
        server.seen = []
        thread = threading.Thread(
            target=server.serve_forever, args=(0.02,), daemon=True
        )
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()


@pytest.fixture
def api(make_client, upstream):
    def make(**options):
        settings = dict(
            image_api_provider="openai", image_api_key="image-key", daily_budget=2
        )
        client = make_client(routers=routers, **(settings | options))
        state = client.app.state
        record = json.loads((FIXTURES / "met-69767.json").read_text("utf-8"))
        record["cell"]["image"] = state.storage.save(
            "cells/an_met69767.png", SOURCE + b"private-text"
        )
        directory = state.settings.var_dir / "analyses"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "an_met69767.json").write_text(json.dumps(record), "utf-8")
        return client

    return make


def multipart(request):
    path, headers, raw = request
    assert path == "/v1/images/edits"
    assert headers["Authorization"] == "Bearer image-key"
    assert "X-Access-Code" not in headers
    assert b"private-text" not in raw and b"an_met" not in raw
    data = BytesParser(policy=default).parsebytes(
        f"Content-Type: {headers['Content-Type']}\r\n\r\n".encode() + raw
    )
    return {
        p.get_param("name", header="Content-Disposition"): p for p in data.iter_parts()
    }


@pytest.mark.parametrize("mode,keyword", [("cleanup", "清稿"), ("fabric", "经纬")])
def test_protocol_export_and_symmetry(api, upstream, mode, keyword):
    client = api(access_code="local-code")
    assert client.get(OPTIONS).json() == {"model": MODEL, "group": "p2"}
    assert not upstream.seen
    result = client.post(
        EDIT, json=REQUEST | {"mode": mode}, headers={"X-Access-Code": "local-code"}
    )
    assert result.status_code == 200, result.text[:200]
    assert result.headers["cache-control"] == "no-store"
    sent = multipart(upstream.seen[0])
    assert set(sent) == {"image[]", "prompt", "model", "n", "output_format"}
    assert sent["model"].get_payload() == MODEL
    assert keyword in sent["prompt"].get_payload(decode=True).decode()
    assert sent["image[]"].get_filename() == "cell.png"
    np.testing.assert_array_equal(
        image.read_png(sent["image[]"].get_payload(decode=True)), image.read_png(SOURCE)
    )
    assert (
        client.get("/files/cells/an_met69767.png").content == SOURCE + b"private-text"
    )
    output = result.json()
    assert output["mode"] == mode and output["model"] == MODEL
    svg = ET.fromstring(base64.b64decode(output["image"].split(",")[1]))
    meta = json.loads(svg.findtext("{*}metadata"))
    assert meta["AIGC"]["Label"] == "1" and meta["AIGC"]["ProduceID"]
    assert meta["model"] == MODEL and meta["group"] == "p2" and meta["mode"] == mode
    label = svg.find("{*}g")
    assert label.findtext("{*}text") == "AI 辅助设计"
    assert label.get("transform").startswith("translate(0 200)")
    href = svg.find("{*}image").get("{http://www.w3.org/1999/xlink}href")
    tile = image.read_png(base64.b64decode(href.split(",")[1]))
    assert tile.shape == (200, 280, 3)
    np.testing.assert_array_equal(tile, np.roll(tile[::-1, ::-1], (1, 1), axis=(0, 1)))
    assert tile.std() > 10
    log = client.app.state.llm.log_path.read_text("utf-8")
    assert "image-key" not in log and "private-text" not in log
    assert json.loads(log)["usage"] == {"total_tokens": 15}
    assert json.loads(log)["model"] == MODEL


def test_configuration_and_consent(api, tmp_path, monkeypatch, upstream):
    monkeypatch.setenv("IMAGE_API_PROVIDER", "openai")
    monkeypatch.setenv("IMAGE_API_KEY", "image-key")
    monkeypatch.setenv("IMAGE_API_MODEL", "gpt-image-2-test")
    settings = load_settings(tmp_path / ".env")
    assert image.configured_model(settings) == "gpt-image-2-test"
    assert "image-key" not in repr(settings)
    disabled = api(image_api_key=None)
    for result in (disabled.get(OPTIONS), disabled.post(EDIT, json=REQUEST)):
        assert result.status_code == 503 and "IMAGE_API_KEY" in result.text
    assert api(access_code="secret").post(EDIT, json=REQUEST).status_code == 401
    client = api()
    for change in (
        {"consent": 1},
        {"consent": False},
        {"mode": "other"},
        {"image": "x"},
        {"analysis_id": "../../uploads"},
        {"model": "other"},
    ):
        assert client.post(EDIT, json=REQUEST | change).status_code in (409, 422)
    assert client.post(EDIT, json={}).status_code == 422
    assert (
        client.post(EDIT, json=REQUEST | {"analysis_id": "an_unknown"}).status_code
        == 404
    )
    state = client.app.state
    state.storage.path_for("cells/an_met69767.png").unlink()
    assert client.post(EDIT, json=REQUEST).status_code == 410
    assert not upstream.seen and not state.llm.budget.used()


def test_rejected_before_sending(api, upstream):
    client = api()
    path = client.app.state.settings.var_dir / "analyses/an_met69767.json"
    data = json.loads(path.read_text("utf-8"))
    data["cell"]["image"] = "/files/uploads/img_met69767.png"
    path.write_text(json.dumps(data), "utf-8")
    assert client.post(EDIT, json=REQUEST).status_code == 410
    data["symmetry"]["group"] = None
    path.write_text(json.dumps(data), "utf-8")
    assert client.get(OPTIONS).status_code == 409
    assert client.post(EDIT, json=REQUEST).status_code == 409
    assert not upstream.seen and not client.app.state.llm.budget.used()


def test_face_check_precedes_model_and_budget(api, upstream, monkeypatch):
    monkeypatch.setattr("app.routers.image.has_face", lambda tile: True)
    client = api()
    assert client.post(EDIT, json=REQUEST).json()["error"]["code"] == "face_detected"
    assert not upstream.seen and not client.app.state.llm.budget.used()


def test_only_chosen_candidate_is_sent(api, upstream):
    client = api()
    state = client.app.state
    candidate = "an_met69767v1"
    record = json.loads((FIXTURES / "met-69767.json").read_text("utf-8"))
    record.update(id=candidate, chosen=1)
    path = f"cells/{candidate}-1.png"
    data = png(255 - image.read_png(SOURCE))
    record["cell"]["image"] = state.storage.save(path, data)
    (state.settings.var_dir / "analyses" / f"{candidate}.json").write_text(
        json.dumps(record), "utf-8"
    )
    assert (
        client.post(EDIT, json=REQUEST | {"analysis_id": candidate}).status_code == 200
    )
    assert multipart(upstream.seen[0])["image[]"].get_payload(decode=True) == data


def test_upstream_and_shared_daily_budget(api, upstream):
    client = api(daily_budget=1, llm_base_url="http://127.0.0.1", llm_text_model="test")
    upstream.status, upstream.body = 302, b"private-text"
    result = client.post(EDIT, json=REQUEST)
    assert result.status_code == 502 and "private-text" not in result.text
    assert client.post(EDIT, json=REQUEST).status_code == 429
    assert (
        client.post(
            "/api/llm/chat", json={"model": "text", "messages": [{}]}
        ).status_code
        == 429
    )
    assert len(upstream.seen) == 1


def test_timeout_and_refund(api, upstream, monkeypatch):
    client = api(llm_timeout=0.15, daily_budget=1)

    async def disconnected(*args, **kwargs):
        raise httpx.ConnectError("secret")

    with monkeypatch.context() as patch:
        patch.setattr(httpx.AsyncClient, "send", disconnected)
        assert client.post(EDIT, json=REQUEST).status_code == 502
        assert client.app.state.llm.budget.used() == 0
    upstream.delay = 0.35
    assert client.post(EDIT, json=REQUEST).status_code == 504
    assert client.app.state.llm.budget.used() == 1


def test_rejects_bad_or_large_replies(api, upstream, monkeypatch):
    client = api(daily_budget=None)
    for bad in (
        b"bad json",
        b'{"data":[{"url":"https://example.com"}]}',
        b'{"data":[{"b64_json":"!"}]}',
        reply(b"not png"),
        reply(SOURCE[:16] + struct.pack(">I", 40000) + SOURCE[20:]),
    ):
        upstream.body = bad
        assert (
            client.post(EDIT, json=REQUEST).json()["error"]["code"]
            == "bad_image_response"
        )
    monkeypatch.setattr(image, "MAX_RESPONSE", 100)
    upstream.body = reply(SOURCE)
    assert client.post(EDIT, json=REQUEST).status_code == 502


@pytest.mark.parametrize("group", list(GROUPS))
def test_group_projector_on_rotated_work_image(group):
    source, kind = cell_for(group)
    h, w = source.shape
    symmetry = wallpaper(source, kind, consistency=1.0)
    assert symmetry.group == group
    matrix = rotation(17)

    def to_work(p, direction=False):
        return matrix @ p + (0 if direction else np.array([172.23, 88.49]))

    quad = [to_work(p).round(2).tolist() for p in ((0, 0), (w, 0), (w, h), (0, h))]
    record = {
        "composition": "wallpaper",
        "chosen": 0,
        "lattices": [{"kind": kind}],
        "cell": {"width": w, "height": h, "quad": quad},
        "symmetry": {"group": group, "ops": _ops_out(symmetry.ops, to_work)},
    }
    tile = OUTPUT[:10, :10]
    ops = pixel_group(record)
    result = average(tile, (w, h), ops)
    assert result.std() > 1
    np.testing.assert_array_equal(result, average(result, (w, h), ops))
    # 独立操作表逐像素检验，与实现中取整后的闭包无关。
    y, x = np.ogrid[:h, :w]
    for linear, (dx, dy) in GROUPS[group]:
        u = (linear[0, 0] * x + linear[0, 1] * y + dx * w).astype(int) % w
        v = (linear[1, 0] * x + linear[1, 1] * y + dy * h).astype(int) % h
        np.testing.assert_array_equal(result, result[v, u])


def test_off_center_half_pixel_wrap_and_equal_weights():
    record = json.loads((FIXTURES / "met-69767.json").read_text("utf-8"))
    # 从工作图的 (30, 50) 旋转 90°，中心回到花回 (1.5, 2)。
    record["cell"].update(
        width=9, height=7, quad=[[30, 50], [30, 59], [23, 59], [23, 50]]
    )
    record["symmetry"]["ops"] = [{"type": "rot2", "center": [28, 51.5]}] * 3
    data = OUTPUT[:7, :9]
    y, x = np.ogrid[:7, :9]
    reflected = data[(4 - y) % 7, (3 - x) % 9]
    expected = (data.astype(int) + reflected + 1) // 2
    np.testing.assert_array_equal(average(data, (9, 7), pixel_group(record)), expected)


def test_unsupported_grids_and_inconsistent_generators():
    record = json.loads((FIXTURES / "met-69767.json").read_text("utf-8"))
    for kind in ("oblique", "hex"):
        with pytest.raises(ValueError, match="斜格"):
            pixel_group(record | {"lattices": [{"kind": kind}]})
    record["symmetry"]["ops"][1]["center"] = [5, 7]
    with pytest.raises(ValueError, match="不相容"):
        pixel_group(record)
    record["symmetry"]["group"] = "pg"
    axis = {"point": [0, 0], "dir": [1, 0]}
    record["symmetry"]["ops"] = [{"type": "mirror", "axis": axis}]
    with pytest.raises(ValueError, match="不足"):
        pixel_group(record)
    record["symmetry"]["ops"][0]["type"] = "glide"
    record["cell"].update(width=279, quad=[[0, 0], [279, 0], [279, 200], [0, 200]])
    with pytest.raises(ValueError, match="半周期"):
        pixel_group(record)


@pytest.mark.parametrize("shift", [-1, 1])
def test_allow_only_the_measured_row_shift(shift):
    record = {
        "composition": "wallpaper",
        "chosen": 0,
        "lattices": [{"kind": "rect", "a": [16, 0], "b": [shift, 16]}],
        "cell": {
            "width": 16,
            "height": 16,
            "quad": [[0, 0], [16, 0], [16 + shift, 16], [shift, 16]],
        },
        "symmetry": {
            "group": "p2",
            "ops": [{"type": "rot2", "center": [5 + shift * 0.75, 12]}],
        },
    }
    elements = pixel_group(record)
    assert len(elements) == 2
    # 工作图上的旋转中心回到单元坐标 (5, 12)，且不丢失逐像素半转对称。
    np.testing.assert_array_equal(elements[1][:, 2], [10, 8])
    record["lattices"][0]["b"][0] = -shift
    with pytest.raises(ValueError, match="定位失真"):
        pixel_group(record)
