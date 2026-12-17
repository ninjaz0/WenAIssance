"""传统色表、Lab 色差和解纹取色回归测试。"""

import csv
import re

import numpy as np

from app.core.settings import ROOT
from app.vision.palette import extract, nearest_name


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
