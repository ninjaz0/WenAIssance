"""色卡：Lab 聚类和合并，按最终色值匹配近似传统色名（PLAN 8.1）。"""

import csv
from functools import cache

import cv2
import numpy as np

from ..core.settings import ROOT

MAX_COLORS = 8
MERGE_DELTA_E = 12.0


def _to_lab(rgb: np.ndarray) -> np.ndarray:
    # 浮点输入得到原始 Lab 尺度，避免把 8 位编码中的亮度差放大 2.55 倍。
    pixels = rgb.astype(np.float32).reshape(-1, 1, 3) / 255
    return cv2.cvtColor(pixels, cv2.COLOR_RGB2LAB).reshape(-1, 3)


@cache
def _color_table() -> tuple[list[str], np.ndarray]:
    path = ROOT / "data" / "colors" / "traditional.csv"
    with path.open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    rgb = [list(bytes.fromhex(row["hex"][1:])) for row in rows]
    return [row["name"] for row in rows], _to_lab(np.array(rgb))


def nearest_name(rgb: np.ndarray) -> str:
    """取 ΔE76 最小的色名。色差相同时按表中顺序选第一个。"""
    names, colors = _color_table()
    distances = np.linalg.norm(colors - _to_lab(rgb), axis=1)
    return names[int(distances.argmin())]


def _swatch(rgb: np.ndarray, share: float) -> dict:
    # 按实际显示的 RGB 匹配，保留取样色，不用色名表里的参考色替换它。
    return {
        "hex": f"#{bytes(rgb).hex().upper()}",
        "name": nearest_name(rgb),
        "approx": True,
        "share": round(share, 4),
    }


def extract(
    cell: np.ndarray, weight: np.ndarray | None = None, seed: int = 7
) -> list[dict]:
    pixels = cell.reshape(-1, 3)
    if weight is not None:
        pixels = pixels[weight.reshape(-1) > 0]
    if len(pixels) == 0:
        return []
    rng = np.random.default_rng(seed)
    if len(pixels) > 20000:
        pixels = pixels[rng.choice(len(pixels), 20000, replace=False)]
    # 纯色直接保留原值，也避免 kmeans 把单个有效像素当成三个一维样本。
    if np.all(pixels == pixels[0]):
        return [_swatch(pixels[0, ::-1], 1.0)]
    lab = (
        cv2.cvtColor(pixels.reshape(-1, 1, 3), cv2.COLOR_BGR2LAB)
        .reshape(-1, 3)
        .astype(np.float32)
    )
    k = min(MAX_COLORS, len(np.unique(lab, axis=0)))
    cv2.setRNGSeed(seed)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5)
    _, labels, centers = cv2.kmeans(lab, k, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
    labels = labels.reshape(-1)
    groups = [[centers[i], int((labels == i).sum())] for i in range(k)]

    def lab_dist(p, q):
        # OpenCV 的 8 位 Lab：L 缩放到 0-255，a、b 偏移 128
        return float(np.linalg.norm((p - q) * np.array([100 / 255, 1, 1])))

    while len(groups) > 1:
        pairs = [
            (lab_dist(groups[i][0], groups[j][0]), i, j)
            for i in range(len(groups))
            for j in range(i + 1, len(groups))
        ]
        d, i, j = min(pairs)
        if d >= MERGE_DELTA_E:
            break
        (ci, ni), (cj, nj) = groups[i], groups[j]
        groups[i] = [(ci * ni + cj * nj) / (ni + nj), ni + nj]
        groups.pop(j)

    total = sum(n for _, n in groups)
    out = []
    for center, n in sorted(groups, key=lambda g: -g[1]):
        lab_px = np.clip(center, 0, 255).astype(np.uint8).reshape(1, 1, 3)
        rgb = cv2.cvtColor(lab_px, cv2.COLOR_LAB2RGB).reshape(3)
        out.append(_swatch(rgb, n / total))
    return out
