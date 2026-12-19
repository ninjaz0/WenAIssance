"""候选晶格的健壮性：切原胞不崩、两轴分别缩放、过滤后再验门槛（PR #30 评审）。

合成图的成绩不能当作真实文物图的成绩对外报告（任务书 A 第 7 节）。
"""

import cv2
import numpy as np
import pytest

from app.core.contracts import contract_errors
from app.vision import analyze
from app.vision.cell import axis_basis
from app.vision.geom import cross
from app.vision.lattice import Lattice, search
from tests.synth import pattern, same_lattice


@pytest.fixture
def api(make_client):
    from app import routers as real_routers

    return make_client(routers=real_routers)


def _post(api, img: np.ndarray):
    png = cv2.imencode(".png", img)[1].tobytes()
    return api.post("/api/analyze", files={"file": ("x.png", png, "image/png")})


def _is_primitive(a, b, na, nb) -> bool:
    return abs(abs(cross(na, nb)) - abs(cross(a, b))) < 0.02 * abs(cross(a, b))


@pytest.mark.parametrize(
    ("a", "b"),
    [
        # B 的复现：2a、3a 的倾斜度因浮点误差略小于 a，被选作 na，切不出原胞
        (
            [10.46656003865251, -4.105168637089329],
            [43.816380332942764, 111.71447898333906],
        ),
        # C 的复现
        ([-26.0, 16.0], [17.0, -20.0]),
    ],
)
def test_axis_basis_returns_primitive_cell_for_reported_vectors(a, b):
    a, b = np.array(a), np.array(b)
    na, nb = axis_basis(a, b)
    assert _is_primitive(a, b, na, nb)


def test_axis_basis_never_fails_on_random_tilted_bases():
    rng = np.random.default_rng(7)
    for _ in range(3000):
        angle = rng.uniform(0, np.pi)
        a = rng.uniform(8, 60) * np.array([np.cos(angle), np.sin(angle)])
        t = angle + rng.uniform(0.3, np.pi - 0.3)
        b = rng.uniform(8, 120) * np.array([np.cos(t), np.sin(t)])
        na, nb = axis_basis(a, b)
        assert _is_primitive(a, b, na, nb), (a, b)


def test_tilted_short_period_pattern_returns_200(api):
    # GPT 在 macOS 上用这张图复现到 500（Linux 上因浮点差异恰好返回 200）
    img, _, _ = pattern((16, 0), (0, 120), size=(360, 300), angle=42, noise=0, seed=3)
    res = _post(api, img)
    assert res.status_code == 200
    assert contract_errors("analysis", res.json()) == []


def _fake_search(lats):
    return lambda gray, mask: (lats, {})


@pytest.mark.parametrize("w, h, angle", [(8, 48, 37), (20, 80, 32), (30, 120, 32)])
def test_tilted_rectangle_preserves_short_repeat(api, w, h, angle):
    img, _, _ = pattern((w, 0), (0, h), size=(360, 300), angle=angle, noise=0, seed=3)
    res = _post(api, img)
    assert res.status_code == 200
    body = res.json()
    assert body["lattices"][0]["kind"] == "rect"
    assert (body["cell"]["width"], body["cell"]["height"]) == (w, h)


def test_narrow_crop_cannot_verify_a_repeat(api):
    img, _, _ = pattern((7, 0), (0, 14), size=(14, 320), noise=0, seed=3)
    res = _post(api, img)
    assert res.status_code == 200
    assert res.json()["lattices"] == []
    assert res.json()["composition"] != "wallpaper"


def test_unverified_candidate_does_not_replace_filtered_default(api, monkeypatch):
    unfit = Lattice(np.array([5000.0, 0.0]), np.array([0.0, 50.0]), 0.9, 0.9)
    unverified = Lattice(np.array([60.0, 0.0]), np.array([0.0, 50.0]), 0.98, None)
    monkeypatch.setattr(analyze, "search", _fake_search([unfit, unverified]))
    img, _, _ = pattern((60, 0), (0, 50), size=(400, 300), noise=0, seed=1)
    assert _post(api, img).json()["lattices"] == []


def test_candidate_that_cannot_be_normalized_is_skipped(api, monkeypatch):
    good = Lattice(np.array([60.0, 0.0]), np.array([0.0, 50.0]), 0.9, 0.9)
    bad = Lattice(np.array([61.0, 0.0]), np.array([0.0, 51.0]), 0.95, 0.95)
    real = analyze.normalize

    def flaky(a, b, shape=None):
        if a[0] == 61.0 or b[1] == 51.0:
            raise ValueError("切不出原胞")
        return real(a, b, shape)

    monkeypatch.setattr(analyze, "search", _fake_search([bad, good]))
    monkeypatch.setattr(analyze, "normalize", flaky)
    img, _, _ = pattern((60, 0), (0, 50), size=(400, 300), noise=0, seed=1)
    res = _post(api, img)
    assert res.status_code == 200
    body = res.json()
    assert [lat["a"] for lat in body["lattices"]] == [[60.0, 0.0]]


def test_weak_candidate_does_not_become_default_after_filtering(api, monkeypatch):
    # 复现 met:70998 未知破损种子 11：第一候选切不出花回被滤掉，
    # 第二候选的自相关和解释力都不够，却成了默认结果
    unfit = Lattice(np.array([5000.0, 0.0]), np.array([0.0, 50.0]), 0.261, 0.0504)
    weak = Lattice(np.array([156.0, 0.0]), np.array([0.0, 108.0]), 0.153, -0.026)
    monkeypatch.setattr(analyze, "search", _fake_search([unfit, weak]))
    rng = np.random.default_rng(0)
    img = rng.integers(0, 255, (400, 400, 3), np.uint8)
    body = _post(api, img).json()
    assert body["lattices"] == []
    assert body["composition"] != "wallpaper"


def test_filtered_first_candidate_promotes_next_one_that_passes(api, monkeypatch):
    unfit = Lattice(np.array([5000.0, 0.0]), np.array([0.0, 50.0]), 0.9, 0.9)
    good = Lattice(np.array([60.0, 0.0]), np.array([0.0, 50.0]), 0.8, 0.8)
    monkeypatch.setattr(analyze, "search", _fake_search([unfit, good]))
    img, _, _ = pattern((60, 0), (0, 50), size=(400, 300), noise=0, seed=1)
    body = _post(api, img).json()
    assert [lat["a"] for lat in body["lattices"]] == [[60.0, 0.0]]
    assert body["composition"] == "wallpaper"


@pytest.mark.parametrize("transpose", [False, True])
def test_odd_size_downscale_keeps_true_period(transpose):
    # 解释力用图按宽度算缩放比例，高度为奇数时纵向周期数从 1.518 算成 1.495，低于 1.5
    img, a, b = pattern((40, 0), (0, 43), size=(240, 67), noise=0, seed=3)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    if transpose:
        gray = np.ascontiguousarray(gray.T)
        a, b = a[::-1], b[::-1]
    lats, info = search(gray, np.ones(gray.shape, np.uint8))
    assert lats, info
    assert same_lattice(a, b, lats[0].a, lats[0].b), (lats[0].a, lats[0].b)


@pytest.mark.parametrize("angle", [7.0, 31.0])
def test_rotation_keeps_damaged_colors_out_of_valid_pixels(angle):
    # 只改遮挡区的填充值，旋转后仍标为有效的像素不应有任何变化
    from app.vision.cell import rotate

    img, _, _ = pattern((60, 0), (0, 50), size=(300, 240), noise=0, seed=2)
    mask = np.ones(img.shape[:2], np.uint8)
    mask[60:140, 90:200] = 0
    dark, light = img.copy(), img.copy()
    dark[mask == 0], light[mask == 0] = 0, 255
    out_dark, mask_dark = rotate(dark, mask, angle)
    out_light, mask_light = rotate(light, mask, angle)
    np.testing.assert_array_equal(mask_dark, mask_light)
    valid = mask_dark > 0
    assert valid.mean() > 0.3  # 画布扩大后四角是空白
    np.testing.assert_array_equal(out_dark[valid], out_light[valid])


@pytest.mark.parametrize("angle", [3.0, -17.0, 31.0])
@pytest.mark.parametrize("value", [1, 255])
def test_rotation_excludes_partial_canvas_samples(angle, value):
    from app.vision.cell import rotate

    # 纯色布面无破损。双线性采样只要混入了画外的黑色，就不能算作实测证据。
    mask = np.full((85, 115), value, np.uint8)
    img = np.full((*mask.shape, 3), 160, np.uint8)
    out, valid = rotate(img, mask, angle)
    assert valid.dtype == mask.dtype
    assert np.count_nonzero(valid) > 0.9 * mask.size
    assert np.all(valid[valid > 0] == value)
    assert np.all(out[valid > 0] == 160)
