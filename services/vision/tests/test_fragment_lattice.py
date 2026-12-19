"""只露出窄边的花回、低反差织纹及单向重复的退化行为。"""

import cv2
import numpy as np
import pytest

from app import routers
from app.core.contracts import contract_errors
from app.vision.cell import normalize, stack_cell
from app.vision.lattice import _weave_repeat, search
from tests.synth import same_lattice


def _crop():
    rng = np.random.default_rng(3)
    tile = cv2.GaussianBlur(rng.integers(0, 255, (180, 200), np.uint8), (0, 0), 2)
    # 只看得到约 1.22 个周期，两个方向都没有常规搜索要求的 30% 重叠。
    return np.tile(tile, (2, 2))[:220, :246].copy()


def _analyze(make_client, gray):
    api = make_client(routers=routers)
    data = cv2.imencode(".png", gray)[1].tobytes()
    resp = api.post("/api/analyze", files={"file": ("x.png", data, "image/png")})
    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert not contract_errors("analysis", result)
    return result


@pytest.mark.parametrize("angle", [0, 2])
def test_narrow_edges_reproduce_both_periods(angle):
    transform = cv2.getRotationMatrix2D((123, 110), angle, 1)
    gray = cv2.warpAffine(_crop(), transform, (246, 220), borderMode=cv2.BORDER_REFLECT)
    lats, info = search(gray, np.ones_like(gray))
    assert info.get("evidence") == "edges"
    assert len(lats) == 1
    rot = transform[:, :2]
    assert same_lattice(rot @ [200, 0], rot @ [0, 180], lats[0].a, lats[0].b, tol=0.05)


def test_edges_must_also_agree_at_corners():
    gray = _crop()
    # 两边的大部分仍然匹配，右下与左上不再相同。
    gray[-40:, -46:] = 255 - gray[-40:, -46:]
    assert not search(gray, np.ones_like(gray))[0]


def test_masked_pixels_cannot_complete_missing_repeats():
    gray = _crop()
    mask = np.ones_like(gray)
    mask[-40:, :] = 0
    assert not search(gray, mask)[0]


@pytest.mark.parametrize("transpose", [False, True])
def test_sparse_cell_uses_narrow_repeat_without_filling_masked_holes(transpose):
    # 仅一个完整花回，窄边可核对前 12 行。原图顶端有一道亮布边。
    tile = np.random.default_rng(7).integers(30, 140, (80, 96, 3), dtype=np.uint8)
    img = np.vstack([tile, tile[:12]])
    img[:2] = 255
    mask = np.ones(img.shape[:2], np.uint8)
    mask[30:34, 10:14] = 0
    if transpose:
        img, mask, tile = img.transpose(1, 0, 2), mask.T, tile.transpose(1, 0, 2)
    h, w = tile.shape[:2]
    rc = normalize(np.array([w, 0]), np.array([0, h]))
    result = stack_cell(img, mask, rc)
    evidence, cell = result["evidence"], result["cell"]
    if transpose:
        evidence, cell, tile = (
            evidence.T,
            cell.transpose(1, 0, 2),
            tile.transpose(1, 0, 2),
        )
    # 互相矛盾时只留离布边更远的一次有效观测；吻合的两次都计入。
    assert (evidence[:2, 16:-16] == 1).all()
    np.testing.assert_array_equal(cell[:2, 16:-16], tile[:2, 16:-16])
    assert (evidence[2:12] == 2).all()
    assert np.count_nonzero(evidence == 0) == 16
    assert not evidence[30:34, 10:14].any()


def test_weak_periodic_texture_has_visible_warning(make_client):
    y, x = np.indices((240, 240))
    # 像素本身独立，只有局部反差沿两轴按 24 px 的周期起伏。
    noise = np.random.default_rng(5).normal(0, 15, x.shape)
    envelope = 1 + 0.075 * (np.cos(x * np.pi / 12) + np.cos(y * np.pi / 12))
    gray = (125 + noise * envelope).astype(np.uint8)
    result = _analyze(make_client, gray)
    assert any("局部织纹" in w for w in result["warnings"])
    lat = result["lattices"][0]
    assert same_lattice([24, 0], [0, 24], lat["a"], lat["b"], tol=0.05)
    assert result["cell"]["evidence"]


def test_unstructured_and_striped_noise_do_not_define_a_texture_lattice():
    y, x = np.indices((240, 240))
    noise = np.random.default_rng(12).normal(0, 15, x.shape)
    for phase in (0, x, x + y):
        envelope = 1 + 0.25 * np.sin(phase * np.pi / 12)
        assert _weave_repeat((125 + noise * envelope).astype(np.uint8), 8) is None


@pytest.mark.parametrize("vertical", [False, True])
def test_one_axis_keeps_the_work_image(make_client, vertical):
    strip = np.random.default_rng(3).integers(0, 255, (240, 96), np.uint8)
    gray = np.tile(strip, (1, 3))[:, :259]
    result = _analyze(make_client, gray.T if vertical else gray)
    assert result["composition"] == "unknown"
    assert not result["lattices"] and result["cell"] is None
    assert result["wenpu_draft"]
    direction = "近竖直" if vertical else "近水平"
    assert any(direction in w and "96 像素" in w for w in result["warnings"])
