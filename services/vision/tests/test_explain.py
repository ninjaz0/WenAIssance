"""按解释力排序晶格候选（PLAN 8.1 第 5 步）。

合成图的成绩不能当作真实文物图的成绩对外报告（任务书 A 第 7 节）。
"""

import cv2
import numpy as np

from app.vision.lattice import explain, prepare, search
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
