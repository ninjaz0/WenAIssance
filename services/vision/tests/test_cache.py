"""解纹结果缓存（任务书 A 12/17：同一张图第二次分析走缓存，不超过 1 秒）。"""

import json

import cv2
import numpy as np
import pytest

from app.core import cache as cache_mod
from app.core.cache import HIT_WARNING
from app.core.contracts import contract_errors
from tests.synth import pattern


@pytest.fixture
def api(make_client):
    from app import routers as real_routers

    return make_client(routers=real_routers)


@pytest.fixture(scope="module")
def png():
    img, _, _ = pattern((60, 0), (0, 50), size=(400, 300), noise=0, seed=1)
    return cv2.imencode(".png", img)[1].tobytes()


def _post(api, data: bytes, **form) -> dict:
    res = api.post(
        "/api/analyze", files={"file": ("x.png", data, "image/png")}, data=form
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert contract_errors("analysis", body) == []
    return body


def test_second_request_hits_cache_within_one_second(api, png):
    first = _post(api, png)
    assert HIT_WARNING not in first["warnings"]
    second = _post(api, png)
    assert second["id"] == first["id"]
    assert second["lattices"] == first["lattices"]
    assert second["cell"] == first["cell"]
    assert second["timing_ms"] < 1000
    # 演示时须明示缓存，且多次命中不会重复叠加
    assert second["warnings"] == [*first["warnings"], HIT_WARNING]
    third = _post(api, png)
    assert third["warnings"].count(HIT_WARNING) == 1


def test_analyze_keeps_cropped_work_but_not_original_upload(api, png):
    roi = {"type": "rect", "points": [[0, 0], [300, 0], [300, 250], [0, 250]]}
    first = _post(api, png, roi=json.dumps(roi))
    work = api.get(f"/files/work/{first['id']}.png")
    assert work.status_code == 200 and work.content != png
    assert api.get(first["cell"]["image"]).status_code == 200
    assert api.get(first["cell"]["evidence"]).status_code == 200
    assert HIT_WARNING in _post(api, png, roi=json.dumps(roi))["warnings"]
    storage = api.app.state.storage
    assert not (storage.files_dir / "uploads").exists()
    assert all(
        path.read_bytes() != png
        for path in storage.files_dir.rglob("*")
        if path.is_file()
    )


def test_different_roi_or_image_misses(api, png):
    first = _post(api, png)
    roi = {"type": "rect", "points": [[0, 0], [300, 0], [300, 250], [0, 250]]}
    framed = _post(api, png, roi=json.dumps(roi))
    assert framed["id"] != first["id"]
    other = cv2.imencode(".png", np.full((300, 400, 3), 128, np.uint8))[1].tobytes()
    assert _post(api, other)["id"] != first["id"]
    assert _post(api, png, px_per_mm="5")["id"] != first["id"]


def test_algorithm_change_invalidates_cache(api, png, monkeypatch):
    first = _post(api, png)
    monkeypatch.setattr(cache_mod, "engine_fingerprint", lambda kind: "changed")
    assert _post(api, png)["id"] != first["id"]


def test_missing_files_fall_back_to_fresh_analysis(api, png, make_client, tmp_path):
    first = _post(api, png)
    cell = first["cell"]["image"].removeprefix("/files/")
    (tmp_path / "var" / "files" / cell).unlink()
    again = _post(api, png)
    assert again["id"] != first["id"]
    assert HIT_WARNING not in again["warnings"]


@pytest.mark.parametrize("contents", ["{", "{}", "[]", '{"warnings":[]}', "null"])
def test_corrupt_cache_is_rebuilt_then_reused(api, png, tmp_path, contents):
    first = _post(api, png)
    (path,) = (tmp_path / "var" / "cache" / "analyze").glob("*.json")
    path.write_text(contents, encoding="utf-8")
    second = _post(api, png)
    assert second["id"] != first["id"]
    assert HIT_WARNING not in second["warnings"]
    assert json.loads(path.read_text("utf-8")) == second
    third = _post(api, png)
    assert third["id"] == second["id"]
    assert HIT_WARNING in third["warnings"]


def test_hit_restores_default_candidate_after_choose(api, png):
    first = _post(api, png)
    if len(first["lattices"]) < 2:
        pytest.skip("这张合成图只有一个候选")
    switched = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 1})
    assert switched.status_code == 200
    hit = _post(api, png)
    assert hit["chosen"] == first["chosen"]
    # 命中后记录恢复为默认候选，再切换仍然可用
    again = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 1})
    assert again.status_code == 200
    assert again.json()["chosen"] == 1
