"""F11：掩膜只排除实物证据，等价变换不能凭空增加观测。"""

import base64
import json
from xml.etree import ElementTree

import cv2
import numpy as np
import pytest

from app import routers
from app.core.settings import ROOT
from app.vision.analyze import png, wallpaper_symmetry
from app.vision.cell import normalize
from app.vision.drawings import render
from app.vision.restore import restore
from tests.synth import pattern
from tests.test_symmetry import GROUPS, HEX_POINT, cell_for, hex_cell


def _record(group="p1", ops=()):
    sample = ROOT / "contracts" / "fixtures" / "analysis" / "met-69767.json"
    record = json.loads(sample.read_text(encoding="utf-8"))
    record["lattices"][0].update(a=[16, 0], b=[0, 16])
    record["cell"].update(
        width=16, height=16, quad=[[0, 0], [16, 0], [16, 16], [0, 16]]
    )
    record["image"].update(width=32, height=32)
    record["symmetry"].update(group=group, ops=list(ops))
    return record


def _rotation(n, center):
    return {"type": f"rot{n}", "center": center, "score": 1}


def _axis(kind, point, direction):
    return {"type": kind, "axis": {"point": point, "dir": direction}, "score": 1}


def test_repeat_excludes_damage_even_if_only_tiny_fragments_survive():
    record = _record()
    img = np.full((32, 32, 3), (42, 12, 9), np.uint8)
    damage = np.ones(img.shape[:2], bool)
    damage[3, 4] = damage[19, 4] = damage[19, 20] = False
    img[damage] = [255, 0, 240]
    cell, counts = restore(record, img, damage)
    assert counts[3, 4] == 3 and counts.sum() == 3
    assert list(cell[3, 4]) == [42, 12, 9]


def test_unknown_pixels_cannot_change_colors_of_isolated_observations():
    counts = np.zeros((16, 16), np.int32)
    counts[4, 4] = counts[11, 11] = 1
    cell = np.zeros((16, 16, 3), np.uint8)
    cell[4, 4] = 255
    result = render(cell, counts)
    assert "#FFFFFF" in result["color"] and "#000000" in result["color"]
    cell[counts == 0] = [117, 219, 91]
    assert render(cell, counts) == result


def test_rotations_and_reflections_compose_without_counting_duplicates():
    ops = [
        _rotation(4, [8, 8]),
        _rotation(2, [8, 8]),
        _rotation(4, [0, 0]),
        _axis("mirror", [8, 8], [0, 1]),
        _axis("mirror", [0, 0], [0, -1]),
    ]
    record = _record("p4m", ops)
    img = np.full((16, 16, 3), [14, 35, 82], np.uint8)
    damage = np.zeros(img.shape[:2], bool)
    _, counts = restore(record, img, damage)
    assert counts[8, 8] == 1  # 旋转中心
    assert counts[8, 1] == counts[3, 3] == 4  # 镜像轴
    assert counts[2, 1] == counts.max() == 8
    damage[:] = True
    damage[1, 2] = False
    cell, counts = restore(record, img, damage)
    assert counts[2, 1] == counts.max() == 1  # 需组合旋转和镜像才能到达
    assert np.array_equal(cell[2, 1], img[1, 2])
    assert counts.sum() == 8


def test_glide_in_work_coordinates_and_unconfirmed_group():
    record = _record("pg", [_axis("glide", [32, 27], [1, 0])])
    record["cell"]["quad"] = [[32, 24], [48, 24], [48, 40], [32, 40]]
    img = np.full((16, 16, 3), 130, np.uint8)
    damage = np.ones(img.shape[:2], bool)
    damage[2, 1] = False
    _, counts = restore(record, img, damage)
    assert counts[4, 9] == 1 and counts.sum() == 2
    record["symmetry"]["group"] = None
    _, counts = restore(record, img, damage)
    assert counts[4, 9] == 0 and counts.sum() == 1


def test_centered_primitive_translation_is_used_once():
    record = _record("cm", [_axis("mirror", [0, 0], [1, 0])])
    record["lattices"][0].update(b=[8, 10], kind="centered")
    record["cell"].update(height=20)
    img = np.full((20, 16, 3), 130, np.uint8)
    damage = np.ones(img.shape[:2], bool)
    damage[2, 1] = False
    _, counts = restore(record, img, damage)
    assert counts[12, 9] == counts[8, 9] == counts[18, 1] == 1
    assert counts.sum() == 4


@pytest.mark.parametrize("group", [*GROUPS, *HEX_POINT, "false-centering"])
def test_detected_group_recovers_cutout_from_the_right_number_of_locations(group):
    """独立合成的 17 个群，另测把 p4g 的滑移误作带心平移的候选。"""
    if group in HEX_POINT:
        gray = hex_cell(group)
        expected = 2 * sum(map(len, HEX_POINT[group]))
        kind = "hex"
    else:
        false_center = group == "false-centering"
        group = "p4g" if false_center else group
        gray, kind = cell_for(group)
        if false_center:
            kind = "centered"
        expected = len(GROUPS[group])
    h, w = gray.shape
    img = cv2.cvtColor(gray.astype(np.uint8), cv2.COLOR_GRAY2BGR)
    a = [w, 0]
    b = [0, h] if kind == "rect" else [w / 2, h / 2]
    rc = normalize(np.array(a), np.array(b))
    record = _record()
    record["lattices"][0].update(a=a, b=b, kind=kind)
    record["cell"].update(width=w, height=h, quad=[[0, 0], [w, 0], [w, h], [0, h]])
    record["symmetry"], _ = wallpaper_symmetry(img, rc, lambda p, _: p, 1.0)
    assert record["symmetry"]["group"] == group
    mask = np.zeros((h, w), bool)
    mask[11:20, 10:17] = True
    cell, counts = restore(record, img, mask)
    assert counts.max() == expected
    if group == "p1":
        assert np.array_equal(counts == 0, mask)
    else:
        assert counts.min() > 0
        # 六角格旋转后的等价位置有亚像素取整误差。
        assert np.abs(cell[mask].astype(float) - img[mask]).mean() < 10


def _post(record, damage):
    return {
        "analysis_id": record["id"],
        "chosen": record["chosen"],
        "mask": base64.b64encode(np.packbits(damage)).decode(),
    }


def _counts(result, shape=(16, 16)):
    return np.frombuffer(base64.b64decode(result["counts"]), "<u4").reshape(shape)


def _read_png(field):
    return cv2.imdecode(
        np.frombuffer(base64.b64decode(field), np.uint8), cv2.IMREAD_COLOR
    )


@pytest.fixture
def example(make_client):
    client = make_client(routers=routers)
    record = _record("p2", [_rotation(2, [8, 8]), _rotation(2, [0, 0])])
    path = client.app.state.settings.var_dir / "analyses" / f"{record['id']}.json"
    path.parent.mkdir()
    path.write_text(json.dumps(record), encoding="utf-8")
    image = np.full((32, 32, 3), [17, 56, 140], np.uint8)
    image[4:9, 5:9] = 240
    client.app.state.storage.save(f"work/{record['id']}.png", png(image))
    return client, record, path


@pytest.mark.parametrize("all_masked", [False, True])
def test_api_hatches_missing_pixels_in_each_download_and_does_not_write(
    example, all_masked
):
    api, record, path = example
    root = api.app.state.settings.var_dir
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    mask = np.ones((32, 32), bool)
    if not all_masked:
        mask[:8, :8] = False
    response = api.post("/api/restore", json=_post(record, mask))
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    result = response.json()
    counts = _counts(result)
    assert counts.max() == (0 if all_masked else 1)
    assert counts[14, 13] == (0 if all_masked else 1)
    assert counts[8, 8] == 0
    for key in ["line", "color"]:
        svg = result[key]
        assert ElementTree.fromstring(svg).attrib["viewBox"] == "0 0 16 16"
        assert 'fill="url(#missing)"' in svg and "斜线表示无观测" in svg
        assert "<image" not in svg and "<script" not in svg
        if not all_masked:
            assert ('fill="none"' in svg) == (key == "line")
    image, evidence = _read_png(result["cell"]), _read_png(result["evidence"])
    assert np.array_equal(image[counts == 0], evidence[counts == 0])
    assert len(np.unique(image[counts == 0], axis=0)) == 2
    assert {p: p.read_bytes() for p in root.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize(
    ("change", "status", "code"),
    [
        ({"analysis_id": "an_../bad"}, 422, "invalid_input"),
        ({"analysis_id": "an_nonexistent"}, 404, "not_found"),
        ({"path": "/files/uploads/secret.png"}, 422, "invalid_input"),
        ({"chosen": True}, 422, "invalid_input"),
        ({"chosen": 2}, 409, "stale_candidate"),
        ({"mask": "!not-base64"}, 422, "bad_mask"),
        ({"mask": "AA=="}, 422, "bad_mask"),
        ({}, 422, "empty_mask"),
    ],
)
def test_api_rejects_invalid_requests(example, change, status, code):
    api, record, _ = example
    data = _post(record, np.zeros((32, 32), bool))
    response = api.post("/api/restore", json={**data, **change})
    assert response.status_code == status
    assert response.json()["error"]["code"] == code


def test_bad_work_image_and_invalid_analysis(example):
    api, record, path = example
    data = _post(record, np.ones((32, 32), bool))
    work = api.app.state.storage.path_for(f"work/{record['id']}.png")
    for content in [png(np.zeros((31, 32, 3), np.uint8)), b"bad data", None]:
        if content is None:
            work.unlink()
        else:
            work.write_bytes(content)
        response = api.post("/api/restore", json=data)
        assert response.status_code == 410 and str(work) not in response.text
    record.update(composition="unknown", cell=None, lattices=[], chosen=None)
    path.write_text(json.dumps(record), encoding="utf-8")
    assert api.post("/api/restore", json=data).status_code == 409
    path.write_text("{}", encoding="utf-8")
    assert api.post("/api/restore", json=data).status_code == 404


def test_real_pipeline_uses_chosen_candidate_and_access_code(make_client):
    api = make_client(routers=routers, access_code="sample")
    headers = {"X-Access-Code": "sample"}
    work, _, _ = pattern((80, 0), (0, 64), seed=3, size=(320, 320))
    response = api.post(
        "/api/analyze",
        files={"file": ("test.png", png(work), "image/png")},
        headers=headers,
    )
    first = response.json()
    selected = api.post(
        f"/api/analyze/{first['id']}/choose", headers=headers, json={"index": 1}
    ).json()
    assert selected["chosen"] == 1
    mask = np.zeros(work.shape[:2], bool)
    mask[10:120, 14:165] = True
    data = _post(selected, mask)
    assert api.post("/api/restore", json=data).status_code == 401
    response = api.post("/api/restore", json=data, headers=headers)
    assert response.status_code == 200, response.text
    result = response.json()
    shape = selected["cell"]["height"], selected["cell"]["width"]
    assert _read_png(result["cell"]).shape[:2] == shape
    assert _counts(result, shape).max() > 0


def test_shifted_rows_exclude_even_fractional_damage_and_map_centers():
    from app.vision.cell import _extract
    from app.vision.restore import _generators

    mask = np.ones((18, 18), np.float32)
    mask[13, 7] = 0
    image = np.zeros((18, 18, 3), np.float32)
    # y=12 时横向剪切 0.75，逐行取整错开一像素。遮挡所占权重只有 1/1024。
    _, valid = _extract(image, mask, 1 / 32, 1 / 32, (16, 16), 1 / 16, fragments=True)
    assert not valid[12, 5]
    assert valid[12, 4]
    record = _record("p2", [_rotation(2, [5.75, 12])])
    rc = normalize(np.array([16.0, 0]), np.array([1.0, 16]))
    linear, offset = next(_generators(record, rc, (32, 32)))
    center = np.array([5, 12])
    np.testing.assert_allclose(linear @ center + offset, center, atol=1e-6)


def test_restore_respects_work_size_when_exact_cell_does_not_fit():
    record = _record()
    record["lattices"][0].update(a=[120, 0], b=[40, 300])
    record["cell"].update(width=120, height=300)
    record["image"].update(width=560, height=760)
    gray = np.full((760, 560, 3), 85, np.uint8)
    damage = np.zeros(gray.shape[:2], bool)
    damage[40:60, 40:60] = True
    cell, counts = restore(record, gray, damage)
    assert counts.shape == (300, 120)
    assert counts.min() > 0
    assert (cell == 85).all()


def test_all_remaining_pixels_are_excluded_when_only_the_frame_is_visible():
    from app.vision.analyze import BACKGROUND_WARNING
    from app.vision.background import background_mask
    from tests.test_background import _framed

    record = _record()
    tile = np.random.default_rng(4).integers(10, 170, (16, 16, 3), np.uint8)
    work, _ = _framed(np.tile(tile, (14, 14, 1)), 252, pad=32)
    mask, share = background_mask(work)
    record["warnings"] = [BACKGROUND_WARNING.format(share=round(100 * share))]
    record["image"].update(width=work.shape[1], height=work.shape[0])
    damage = mask.astype(bool)
    _, evidence = restore(record, work, damage)
    assert not evidence.any()
    assert damage.any() and not damage.all()
