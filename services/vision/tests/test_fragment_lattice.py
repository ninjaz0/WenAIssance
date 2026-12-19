"""只露出窄边的花回、低反差织纹及单向重复的退化行为。"""

import json

import cv2
import numpy as np
import pytest

from app import routers
from app.core.contracts import contract_errors
from app.vision.cell import normalize, stack_cell
from app.vision.lattice import _weave_repeat, search
from tests.synth import pattern, row_bands, same_lattice, tiled_texture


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


@pytest.mark.parametrize("seed", [5, 6, 7])
def test_coarse_pattern_and_fine_weave_are_both_selectable(make_client, seed):
    y, x = np.indices((240, 240))
    noise = np.random.default_rng(seed).normal(0, 15, x.shape)
    envelope = 1 + 0.09 * (np.cos(x * np.pi / 12) + np.cos(y * np.pi / 12))
    cell = tiled_texture((80, 0), (0, 72), (240, 240), seed=seed).astype(float)
    cell = cv2.GaussianBlur(cell, (0, 0), 5)
    gray = np.clip(
        125 + noise * envelope + 1.1 * (cell - cell.mean()) / cell.std(), 0, 255
    ).astype(np.uint8)
    api = make_client(routers=routers)
    data = cv2.imencode(".png", gray)[1].tobytes()
    first = api.post(
        "/api/analyze", files={"file": ("x.png", data, "image/png")}
    ).json()
    assert not contract_errors("analysis", first)
    assert first["chosen"] == 0
    big, small = first["lattices"]
    assert same_lattice([80, 0], [0, 72], big["a"], big["b"], tol=0.05)
    assert same_lattice([24, 0], [0, 24], small["a"], small["b"], tol=0.05)
    for index in (1, 0):
        response = api.post(f"/api/analyze/{first['id']}/choose", json={"index": index})
        assert response.status_code == 200
        chosen = response.json()
        assert not contract_errors("analysis", chosen)
        assert chosen["chosen"] == index
        assert (chosen["cell"]["image"] == first["cell"]["image"]) == (index == 0)
        assert any("候选 2 按局部织纹" in w for w in chosen["warnings"])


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
    warning = next(w for w in result["warnings"] if direction in w)
    assert "96 像素" in warning
    # 说明另一方向的证据有多弱；整图上传时提示扩大框选也没有用。
    assert "另一方向最强的自相关只有" in warning
    assert "接近整张图片" in warning


def _post(make_client, gray, roi=None):
    api = make_client(routers=routers)
    data = cv2.imencode(".png", gray)[1].tobytes()
    form = {"roi": json.dumps(roi)} if roi else {}
    resp = api.post(
        "/api/analyze", files={"file": ("x.png", data, "image/png")}, data=form
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_partial_selection_only_suggests_widening(make_client):
    gray = np.tile(
        np.random.default_rng(3).integers(0, 255, (240, 96), np.uint8), (2, 3)
    )
    roi = {"type": "rect", "points": [[0, 0], [259, 0], [259, 240], [0, 240]]}
    result = _post(make_client, gray, roi)
    assert not result["lattices"]
    warning = next(w for w in result["warnings"] if "近水平" in w)
    assert "至少两个完整花回" in warning
    assert "接近整张图片" not in warning


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_staggered_rows_need_diagonal_confirmation(seed):
    img, a, b = pattern((210, 0), (105, 170), size=(480, 380), seed=seed)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lats, _ = search(gray, np.ones_like(gray))
    assert lats and same_lattice(a, b, lats[0].a, lats[0].b, tol=0.05)


@pytest.mark.parametrize("vertical", [False, True])
def test_many_repeats_along_one_axis_are_not_two_dimensional(vertical):
    gray = row_bands(90, (560, 480), seed=1)
    if vertical:
        gray = gray.T
    lats, info = search(gray, np.ones_like(gray))
    assert not lats
    assert abs(info["single_shift"][int(vertical)]) == pytest.approx(90, abs=2)


# 横向约 198 像素、竖向只露出约 1.6 个周期，与 Met 66428 的选区尺寸相同。
@pytest.mark.parametrize("b", [(0, 350), (90, 350)])
@pytest.mark.parametrize("seed", [1, 2, 3])
def test_two_axes_with_few_vertical_periods(b, seed):
    gray = tiled_texture((198, 0), b, (530, 575), seed)
    lats, _ = search(gray, np.ones_like(gray))
    assert lats and same_lattice((198, 0), b, lats[0].a, lats[0].b, tol=0.05)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_rows_that_differ_do_not_make_a_second_axis(seed):
    # 横带各自沿 x 重复、彼此内容不同，好比配色和母题逐行变化的织物：只能报单向重复。
    gray = row_bands(198, (530, 575), seed=seed)
    lats, info = search(gray, np.ones_like(gray))
    assert not lats
    assert abs(info["single_shift"][0]) == pytest.approx(198, abs=2)
    assert info["second_score"] < 0.5 * info["single_score"]


def _seams(shift):
    gray = tiled_texture((120, 0), (shift, 100), (480, 420), seed=4)
    img = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    rc = normalize(np.array([120.0, 0.0]), np.array([shift, 100.0]))
    assert rc.exact and rc.kind == "rect"
    cell = stack_cell(img, np.ones(gray.shape, np.uint8), rc)["cell"].astype(float)
    return np.abs(cell[-1] - cell[0]).mean(), np.abs(cell[:, -1] - cell[:, 0]).mean()


@pytest.mark.parametrize("shift", [1.5, -2.2])
def test_row_shift_is_sheared_so_rect_tiling_has_no_seam(shift):
    # 下一行花回错开 1–2 像素仍算矩形格，纹谱却按矩形平铺。
    # 单元的接缝应与没有错位的同一纹理一样，不能多出错开的那一段。
    top, side = _seams(shift)
    top0, side0 = _seams(0.0)
    assert top <= 1.1 * top0
    assert side <= 1.1 * side0
