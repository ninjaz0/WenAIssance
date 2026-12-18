"""弱纹理、少量重复和单向重复的合成回归用例，不计入真实图准确率。"""

import cv2
import numpy as np
import pytest

from app.vision.lattice import (
    MIN_EXPLAIN,
    MIN_SCORE,
    Lattice,
    _check_supercell,
    _direct_candidate,
    autocorr,
    prepare,
    search,
)
from tests.synth import pattern, same_lattice


@pytest.mark.parametrize("angle", [0, 6])
def test_two_repeats_with_little_diagonal_overlap(angle):
    # 两轴各不到两次重复，对角重叠不足 30%，只按常规节点数会漏掉真解。
    img, a, b = pattern(
        (130, 0), (0, 120), size=(251, 235), angle=angle, noise=4, seed=2
    )
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lats, info = search(gray, np.ones_like(gray))
    assert lats, info
    assert lats[0].score >= MIN_SCORE and lats[0].explain >= MIN_EXPLAIN
    assert same_lattice(a, b, lats[0].a, lats[0].b, tol=0.05)


def test_motif_with_changing_contrast():
    # 同一纹理在不同块上明暗翻转，灰度相关抵消，但局部反差仍重复。
    rng = np.random.default_rng(0)
    y, x = np.indices((86, 96))
    tile = rng.normal(size=x.shape) * np.clip((26 - np.hypot(x - 48, y - 43)) / 7, 0, 1)
    signs = rng.choice([-1, 1], size=(4, 4)).repeat(86, axis=0).repeat(96, axis=1)
    texture = np.tile(tile, (4, 4)) * signs
    gray = np.clip(126 + texture * 40 + rng.normal(0, 2, texture.shape), 0, 255).astype(
        np.uint8
    )
    lats, info = search(gray, np.ones_like(gray))
    assert lats, info
    assert same_lattice([96, 0], [0, 86], lats[0].a, lats[0].b, tol=0.05)


def test_equal_peaks_prefer_nearby_repeats():
    rng = np.random.default_rng(11)
    z = np.tile(rng.standard_normal((30, 26)).astype(np.float32), (7, 7))
    acf, frac = autocorr(z, np.ones_like(z))
    # 三倍和二倍位移的峰略高，但都在同一条直线上。
    peaks = [
        (np.array(v, float), score)
        for v, score in [
            ((78, 0), 1.0),
            ((52, 0), 0.999),
            ((0, 30), 0.998),
            ((26, 0), 0.997),
        ]
    ]
    result = _direct_candidate(peaks, acf, frac, 8)
    assert result is not None
    assert same_lattice([26, 0], [0, 30], result.a, result.b)


def test_strong_short_period_beats_a_distant_multiple():
    img, a, b = pattern((32, 0), (0, 36), size=(448, 180), noise=1, seed=3)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    half = cv2.resize(gray, (224, 90), interpolation=cv2.INTER_AREA)
    mask = np.ones_like(half, bool)
    z = prepare(half, mask, 0.5)
    direct = Lattice(a, b, 0.7)
    multiple = Lattice(b, -a * 7, 0.8)
    winner = _check_supercell(multiple, direct, half, mask, np.array([0.5, 0.5]), z)
    assert same_lattice(a, b, winner.a, winner.b)
    # 不是整数倍的强峰不能靠面积小取代原候选。
    unrelated = Lattice(a * 1.5, b, 0.7)
    assert (
        _check_supercell(multiple, unrelated, half, mask, np.array([0.5, 0.5]), z)
        is multiple
    )


def test_parallel_stripes_do_not_define_a_second_period():
    y, x = np.indices((192, 256))
    for coord in (x, x + y):
        gray = (120 + 70 * np.sin(coord * 2 * np.pi / 36)).astype(np.uint8)
        assert not search(gray, np.ones_like(gray))[0]


@pytest.mark.parametrize("angle", [5, 15, 87, 115])
def test_rasterized_stripes_do_not_create_a_lattice(angle):
    y, x = np.indices((192, 256))
    theta = np.deg2rad(angle)
    phase = (x * np.cos(theta) + y * np.sin(theta)) * 2 * np.pi / 36
    wave = np.sin(phase)
    noise = np.random.default_rng(3).normal(0, 2, wave.shape)
    for signal in (70 * wave, 70 * np.sign(wave), 70 * wave + noise):
        gray = (120 + signal).astype(np.uint8)
        assert not search(gray, np.ones_like(gray))[0]


def test_mask_boundary_is_not_a_second_stripe_direction():
    y, x = np.indices((192, 256))
    theta = np.deg2rad(15)
    phase = (x * np.cos(theta) + y * np.sin(theta)) * 2 * np.pi / 36
    gray = (120 + 70 * np.sin(phase)).astype(np.uint8)
    valid = np.hypot(x - 62, y - 84) > 37
    gray[~valid] = 255
    assert not search(gray, valid)[0]


@pytest.mark.parametrize("angle", [0, 15])
def test_one_row_of_dots_does_not_make_a_stripe_lattice(angle):
    y, x = np.indices((192, 256))
    t = np.deg2rad(angle)
    v = y * np.cos(t) - x * np.sin(t)
    gray = (125 + 90 * np.sign(np.sin(v * 2 * np.pi / 20))).astype(np.uint8)
    for u in range(18, 255, 48):
        cv2.circle(gray, (u, 70), 4, 110, -1)
    lats, info = search(gray, np.ones_like(gray))
    assert not lats and info["gradient_directions"] == 1


def test_oblique_grid_keeps_weak_second_period():
    y, x = np.indices((192, 256))
    theta = np.deg2rad(15)
    u, v = (
        np.array([np.cos(theta), np.sin(theta)]),
        np.array([-np.sin(theta), np.cos(theta)]),
    )
    wave = np.sin((x * u[0] + y * u[1]) * 2 * np.pi / 36)
    cross = np.sin((x * v[0] + y * v[1]) * 2 * np.pi / 31)
    gray = (120 + 70 * wave + 5 * cross).astype(np.uint8)
    lats, info = search(gray, np.ones_like(gray))
    assert lats, info
    assert same_lattice(u * 36, v * 31, lats[0].a, lats[0].b, tol=0.05)


def test_repeated_random_strip_has_only_one_period():
    strip = np.random.default_rng(5).integers(0, 256, (192, 36)).astype(np.uint8)
    gray = np.tile(strip, (1, 8))[:, :256]
    assert not search(gray, np.ones_like(gray))[0]
