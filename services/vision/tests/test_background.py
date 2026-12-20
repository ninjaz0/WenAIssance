"""整图解纹时排除贴边纯色背景：只排除有把握的背景，绝不削掉织物，框选时不介入。"""

import json

import cv2
import numpy as np
import pytest

from app import routers as real_routers
from app.vision.background import background_mask
from app.vision.lattice import search
from tests.synth import low_contrast_cell, pattern, same_lattice

PAD = 80


def _framed(img, color, pad=PAD, quad=False, seed=0):
    """把织物放在纯色衬底上。quad 时织物剪成不规则四边形。返回 (图, 织物真值)。"""
    h, w = img.shape[:2]
    rng = np.random.default_rng(seed)
    out = np.full((h + 2 * pad, w + 2 * pad, 3), color, np.float32)
    out = np.clip(out + rng.normal(0, 1.5, out.shape), 0, 255).astype(np.uint8)
    keep = np.ones((h, w), np.uint8)
    if quad:
        keep[:] = 0
        inset = rng.integers(0, 40, (4, 2))
        corners = np.array([[0, 0], [w, 0], [w, h], [0, h]]) + inset * [
            [1, 1],
            [-1, 1],
            [-1, -1],
            [1, -1],
        ]
        cv2.fillPoly(keep, [corners.astype(np.int32)], 1)
    sub = out[pad : pad + h, pad : pad + w]
    sub[keep > 0] = img[keep > 0]
    truth = np.zeros(out.shape[:2], np.uint8)
    truth[pad : pad + h, pad : pad + w] = keep
    return out, truth


def _png(img) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


@pytest.mark.parametrize("color", [(240, 240, 240), (20, 20, 20), (128, 128, 128)])
@pytest.mark.parametrize("quad", [False, True])
def test_frame_is_removed_without_cutting_fabric(color, quad):
    img, ta, tb = pattern((90, 0), (0, 80), size=(500, 400), seed=2)
    framed, truth = _framed(img, color, quad=quad, seed=2)
    found = background_mask(framed)
    assert found is not None
    mask, share = found
    assert 0.3 < share < 0.6
    assert not ((truth > 0) & (mask == 0)).any(), "织物像素被当成背景"
    # 留在掩膜里的背景只能是布边一圈
    assert ((truth == 0) & (mask > 0)).sum() < 0.06 * (truth == 0).sum()
    lats, _ = search(cv2.cvtColor(framed, cv2.COLOR_BGR2GRAY), mask)
    assert lats and same_lattice(lats[0].a, lats[0].b, ta, tb)


def test_frame_used_to_double_the_period():
    """不排除时白边让晶格变成倍周期，这是本功能要解决的问题。"""
    img, ta, tb = pattern((120, 0), (0, 110), size=(500, 400), seed=1)
    framed, _ = _framed(img, (240, 240, 240))
    gray = cv2.cvtColor(framed, cv2.COLOR_BGR2GRAY)
    plain, _ = search(gray, np.ones(gray.shape, np.uint8))
    assert not (plain and same_lattice(plain[0].a, plain[0].b, ta, tb))
    mask, _ = background_mask(framed)
    lats, _ = search(gray, mask)
    assert lats and same_lattice(lats[0].a, lats[0].b, ta, tb)


def test_pattern_touching_every_edge_is_left_alone():
    for seed in (1, 2, 3):
        img, _, _ = pattern((90, 0), (0, 80), size=(500, 400), seed=seed)
        assert background_mask(img) is None


def test_plain_ground_with_sparse_motifs_is_fabric_not_background():
    """底色铺满全图、花纹稀疏时，贴边的底色不是背景。"""
    img = np.full((500, 600, 3), (30, 40, 160), np.uint8)
    for x in range(40, 600, 150):
        for y in range(40, 500, 125):
            cv2.circle(img, (x, y), 18, (200, 220, 240), -1)
    assert background_mask(img) is None


def test_solid_color_is_not_background():
    assert background_mask(np.full((400, 500, 3), 200, np.uint8)) is None


def test_low_contrast_frame_falls_back_to_whole_image():
    """衬底和织物底色太接近时分不可靠，宁可不排除。"""
    fabric = np.tile(low_contrast_cell(), (3, 4, 1))
    ground = cv2.cvtColor(np.array([[[40, 6.8, 18.5]]], np.float32), cv2.COLOR_LAB2BGR)
    color = tuple(int(c) + 3 for c in ground[0, 0] * 255)
    framed, _ = _framed(fabric, color, pad=50)
    assert background_mask(framed) is None
    # 同一块低对比织物放在白底上仍能分出来，且不削织物
    framed, truth = _framed(fabric, (240, 240, 240), pad=50)
    mask, _ = background_mask(framed)
    assert not ((truth > 0) & (mask == 0)).any()


@pytest.fixture
def api(make_client):
    return make_client(routers=real_routers)


def test_api_whole_image_excludes_frame_and_choose_keeps_it(api):
    img, ta, tb = pattern((120, 0), (0, 110), size=(500, 400), seed=1)
    framed, _ = _framed(img, (240, 240, 240))
    resp = api.post(
        "/api/analyze", files={"file": ("x.png", _png(framed), "image/png")}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert any(w.startswith("已排除贴着图边的纯色背景") for w in body["warnings"])
    lat = body["lattices"][0]
    assert same_lattice(ta, tb, lat["a"], lat["b"])
    assert len(body["lattices"]) > 1
    again = api.post(f"/api/analyze/{body['id']}/choose", json={"index": 1}).json()
    assert any(w.startswith("已排除贴着图边的纯色背景") for w in again["warnings"])


@pytest.mark.parametrize("roi_type", ["rect", "quad"])
@pytest.mark.parametrize("near_full", [False, True])
def test_api_user_selection_is_not_second_guessed(api, roi_type, near_full):
    """用户框选了就以框选为准，即使选区里带着衬底也不排除。"""
    img, _, _ = pattern((120, 0), (0, 110), size=(500, 400), seed=1)
    framed, _ = _framed(img, (240, 240, 240))
    h, w = framed.shape[:2]
    pts = [[5, 5], [w - 5, 5], [w - 5, h - 5], [5, h - 5]]
    if near_full:
        # 即使仅排除最左侧的一列像素，手动框选也优先于自动识别背景。
        pts = [[1, 0], [w, 0], [w, h], [1, h]]
    elif roi_type == "quad":
        pts[1] = [w - 12, 8]
    resp = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(framed), "image/png")},
        data={"roi": json.dumps({"type": roi_type, "points": pts})},
    )
    assert resp.status_code == 200, resp.text
    assert not any("纯色背景" in w for w in resp.json()["warnings"])
