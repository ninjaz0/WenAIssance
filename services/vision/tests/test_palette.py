"""传统色表、Lab 色差和解纹取色回归测试。"""

import csv
import re

import cv2
import numpy as np

from app.core.settings import ROOT
from app.vision import palette as P
from app.vision.palette import extract, nearest_name
from tests.synth import LOW_GROUND, lab_image, low_contrast_cell


def test_traditional_colors_are_traceable_and_distinct():
    path = ROOT / "data" / "colors" / "traditional.csv"
    with path.open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    assert len(rows) == 100
    for field in ("name", "hex", "source", "crosscheck"):
        assert len({row[field] for row in rows}) == len(rows)
    for row in rows:
        assert row["name"].strip()
        assert re.fullmatch(r"#[0-9A-F]{6}", row["hex"])
        assert re.fullmatch(r"longtian#L[1-9]\d*", row["source"])
        assert re.fullmatch(r"zerosoul#L[1-9]\d*", row["crosscheck"])
        rgb = np.frombuffer(bytes.fromhex(row["hex"][1:]), dtype=np.uint8)
        assert nearest_name(rgb) == row["name"]


def test_lab_distance_uses_unscaled_lightness_and_keeps_sample():
    # 直接比较 OpenCV 8 位 Lab 会把这个蓝色判为黛。
    cell = np.full((5, 6, 3), (103, 58, 43), np.uint8)
    assert extract(cell) == [
        {"hex": "#2B3A67", "name": "藏青", "approx": True, "share": 1.0}
    ]


def test_evidence_filters_pixels_before_naming():
    cell = np.zeros((2, 2, 3), np.uint8)
    weight = np.zeros((2, 2), np.uint8)
    assert extract(cell, weight) == []
    cell[1, 0] = [0, 76, 255]
    weight[1, 0] = 1
    assert extract(cell, weight) == [
        {"hex": "#FF4C00", "name": "朱红", "approx": True, "share": 1.0}
    ]


def test_multicolor_palette_is_bounded_and_ordered():
    cell = np.random.default_rng(5).integers(0, 256, (180, 180, 3), dtype=np.uint8)
    colors = extract(cell)
    assert 1 < len(colors) <= 8
    shares = [color["share"] for color in colors]
    assert shares == sorted(shares, reverse=True)
    assert abs(sum(shares) - 1) <= 0.0004
    for color in colors:
        display = np.frombuffer(bytes.fromhex(color["hex"][1:]), dtype=np.uint8)
        assert color["name"] == nearest_name(display)
        assert color["approx"] is True


# ---------- 低对比花纹（Met 44121 曾被合并成一色）与真正的纯色 ----------


def _delta_e(hex1: str, hex2: str) -> float:
    rgb = np.array([list(bytes.fromhex(h[1:])) for h in (hex1, hex2)], np.uint8)
    lab = cv2.cvtColor(
        rgb.reshape(-1, 1, 3).astype(np.float32) / 255, cv2.COLOR_RGB2LAB
    )
    return float(np.linalg.norm(lab[0, 0] - lab[1, 0]))


def test_low_contrast_motif_keeps_its_own_color():
    cell = low_contrast_cell()
    colors = extract(cell)
    assert len(colors) == 2, colors
    # 两色之间的色差落在"要看图上是否分得开"的区间，用的不是降低后的全局阈值。
    assert (
        P.NOISE_DELTA_E
        <= _delta_e(colors[0]["hex"], colors[1]["hex"])
        < P.MERGE_DELTA_E
    )
    assert colors[0]["share"] > colors[1]["share"]  # 底色面积最大，排第一
    weight = np.ones(cell.shape[:2], np.uint8)
    assert len(extract(cell, weight)) == 2


def test_flat_color_with_noise_stays_single():
    lab = np.broadcast_to(np.array(LOW_GROUND), (160, 130, 3))
    img = lab_image(lab).astype(np.float32)
    img += np.random.default_rng(11).normal(0, 6, img.shape)
    noisy = np.clip(np.rint(img), 0, 255).astype(np.uint8)
    assert len(extract(noisy)) == 1


def test_sparse_noise_does_not_form_a_second_color():
    cell = np.full((160, 130, 3), 110, dtype=np.uint8)
    cell[::7, ::7] = 132
    assert len(extract(cell)) == 1


def test_lighting_gradient_stays_single():
    """同一种颜色从暗到亮渐变（光照、褪色），色差和花纹相当，也不能拆成两色。"""
    h, w = 160, 130
    lab = np.zeros((h, w, 3))
    lab[..., 0] = np.linspace(36, 47, w)[None, :]
    lab[..., 1], lab[..., 2] = LOW_GROUND[1], LOW_GROUND[2]
    img = lab_image(lab).astype(np.float32)
    img += np.random.default_rng(12).normal(0, 1.5, img.shape)
    ramp = np.clip(np.rint(img), 0, 255).astype(np.uint8)
    assert len(extract(ramp)) == 1


def test_large_image_split_check_is_downsampled():
    cell = cv2.resize(
        low_contrast_cell(), (1040, 1280), interpolation=cv2.INTER_NEAREST
    )
    lab, valid = P._split_view(cell, np.ones(cell.shape[:2], np.uint8))
    assert max(lab.shape[:2]) == P.SPLIT_SIDE and valid.shape == lab.shape[:2]
    assert len(extract(cell)) == 2


def test_two_color_cell_uses_the_pickable_area_for_ground():
    from app.vision.motif import pick, quantize

    # 深色实心条占四成，浅底上的孤立深色点另占一成半。点选前的中值
    # 滤波会去掉这些点，不能让它们把整块条纹变成不可点选的底色。
    cell = np.full((60, 100, 3), 210, np.uint8)
    cell[:, :40] = 45
    cell[::2, 40::2] = 45
    weight = np.ones(cell.shape[:2], np.uint8)
    colors = extract(cell, weight)
    assert len(colors) == 2
    hexes = [c["hex"] for c in colors]
    labels = quantize(cell, hexes)
    assert labels[30, 20] == 1
    assert labels[30, 80] == 0
    assert colors[0]["share"] == round(float((labels == 0).mean()), 4)
    assert pick(cell, hexes, 20, 30, tile=False).mask.sum() > 2000


def test_unobserved_pixels_cannot_decide_two_color_ground():
    # 右侧没有证据。任意改变那里的填充色，不影响排序或占比。
    cell = np.full((40, 100, 3), 210, np.uint8)
    cell[:, :32] = 45
    weight = np.ones(cell.shape[:2], np.uint8)
    weight[:, 50:] = 0
    colors = extract(cell, weight)
    cell[:, 50:] = 0
    assert extract(cell, weight) == colors
    assert [c["share"] for c in colors] == [0.64, 0.36]
