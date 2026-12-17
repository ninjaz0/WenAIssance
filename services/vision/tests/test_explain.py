"""按解释力排序晶格候选（PLAN 8.1 第 5 步）。

合成图的成绩不能当作真实文物图的成绩对外报告（任务书 A 第 7 节）。
"""

import cv2
import numpy as np
import pytest

from app.vision.lattice import _resize_masked, explain, prepare, search
from tests.synth import pattern, same_lattice


def _z(img: np.ndarray, k: float = 0.25) -> np.ndarray:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    return prepare(small, np.ones(small.shape, np.uint8), 0.5)


def test_true_lattice_beats_half_and_matches_double():
    img, a, b = pattern((280, 0), (0, 200), seed=5)
    z, k = _z(img), 0.25
    ones = np.ones(z.shape, bool)
    true = explain(z, ones, a * k, b * k)
    half = explain(z, ones, a * k / 2, b * k)
    double = explain(z, ones, a * k * 2, b * k)
    assert true > 0.5
    assert half < true - 0.2, (half, true)
    assert abs(double - true) < 0.1 * true, (double, true)


def test_too_few_periods_returns_none():
    img, a, b = pattern((280, 0), (0, 200), size=(600, 260), seed=5)
    z, k = _z(img), 0.25
    ones = np.ones(z.shape, bool)
    assert explain(z, ones, a * k, b * k * 2) is None  # 纵向不到 1.5 个周期


def test_explain_can_compare_blocks_when_one_checkerboard_fold_is_hidden():
    y, x = np.indices((96, 96))
    # 交错遮掉一半重复块，剩下的块仍可按行、列互相验证。
    mask = (x // 16 + y // 16) % 2 == 0
    z = ((x // 2 + 3 * (y // 2)) % 8).astype(np.float32)
    score = explain(z, mask, np.array([16, 0]), np.array([0, 16]))
    assert score == pytest.approx(1.0)


def _alternating(seed: int = 4) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """团花和夹花横向交替（类似 Met 67953）：自相关在半周期上也有高峰，真周期是两倍宽。"""
    rng = np.random.default_rng(seed)
    w, h, pa, pb = 1200, 900, 240, 180
    img = np.full((h, w, 3), (60, 90, 120), np.uint8)
    for j in range(-1, h // pb + 2):
        for i in range(-1, w // (pa // 2) + 2):
            cx, cy = i * pa // 2 + 60, j * pb + 90
            if i % 2:  # 团花和夹花交替：颜色、大小相近，外形不同
                cv2.circle(img, (cx, cy), 50, (200, 210, 220), -1)
            else:
                pts = np.array(
                    [[cx, cy - 55], [cx + 45, cy], [cx, cy + 55], [cx - 45, cy]]
                )
                cv2.fillPoly(img, [pts.astype(np.int32)], (200, 210, 220))
    img = np.clip(img + rng.normal(0, 5, img.shape), 0, 255).astype(np.uint8)
    return img, np.array([pa, 0.0]), np.array([0.0, pb])


def test_alternating_motifs_pick_full_period():
    img, a, b = _alternating()
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lats, info = search(gray, np.ones(gray.shape, np.uint8))
    assert lats, info
    assert same_lattice(a, b, lats[0].a, lats[0].b), (lats[0].a, lats[0].b)
    assert lats[0].explain is not None and lats[0].explain > 0.3


def test_resizing_uses_valid_area_and_rejects_insufficient_coverage():
    gray = np.array([[10, 255, 10, 20], [255, 255, 30, 255]], np.uint8)
    weight = (gray != 255).astype(np.float32)
    small, coverage = _resize_masked(gray, weight, (2, 1))
    np.testing.assert_array_equal(coverage, [[0, 0.75]])
    np.testing.assert_array_equal(small, [[0, 20]])


def test_regular_holes_in_flat_image_do_not_create_a_lattice():
    y, x = np.indices((1024, 1024))
    mask = (((x - 1) % 80 >= 35) | ((y - 1) % 80 >= 35)).astype(np.uint8)
    for fill in (100, 0, 255):
        gray = np.where(mask, 100, fill).astype(np.uint8)
        assert not search(gray, mask)[0]


@pytest.mark.parametrize("size", [(480, 360), (971, 733)])
def test_masked_pixels_cannot_change_lattice_or_explanation(size):
    # 小图只缩放解释力用图，大图还需缩放自相关用图。
    w, h = size
    img, a, b = pattern((w // 6, 0), (0, h // 6), size=size, seed=5)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    mask = np.full(gray.shape, 255, np.uint8)
    mask[31:124, 63:236] = 0
    gray[mask == 0] = 0
    expected, info = search(gray, mask)
    assert expected and same_lattice(a, b, expected[0].a, expected[0].b)
    gray[mask == 0] = 255
    actual, new_info = search(gray, mask)
    assert new_info == info
    for old, new in zip(expected, actual, strict=True):
        np.testing.assert_array_equal(old.a, new.a)
        np.testing.assert_array_equal(old.b, new.b)
        assert (old.score, old.explain) == (new.score, new.explain)
