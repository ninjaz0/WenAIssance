"""色卡：Lab 聚类和合并，按最终色值匹配近似传统色名（PLAN 8.1）。"""

import csv
from functools import cache

import cv2
import numpy as np

from ..core.settings import ROOT
from .motif import quantize

MAX_COLORS = 8
MERGE_DELTA_E = 12.0
# 小色差仍然合并，处在两个阈值之间时检查是否有空间上分离的色块。
NOISE_DELTA_E = 6.0
# 判断"分得开"时在缩小的图上看邻域，长边不超过这个像素数，整张工作图也很快。
SPLIT_SIDE = 256
# 两组像素各自在邻域中属于同色的比例，越高越成片。
MIN_COHERENCE = 0.9
# 两组连线中段的像素占比。光照渐变是一条连续带，中段很多；花纹和底色之间只有边缘过渡。
MAX_BRIDGE = 0.12
_LAB_SCALE = np.array([100 / 255, 1, 1], np.float32)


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


def _lab_dist(p: np.ndarray, q: np.ndarray) -> float:
    # OpenCV 的 8 位 Lab：L 缩放到 0-255，a、b 偏移 128
    return float(np.linalg.norm((p - q) * _LAB_SCALE))


def _split_view(cell: np.ndarray, weight: np.ndarray | None):
    """缩小后的 8 位 Lab 图和有效像素，用来检查两组颜色在图上是否成片。"""
    h, w = cell.shape[:2]
    f = min(1.0, SPLIT_SIDE / max(h, w))
    size = (max(1, round(w * f)), max(1, round(h * f)))
    img = cell if f == 1 else cv2.resize(cell, size, interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    if weight is None:
        valid = np.ones(lab.shape[:2], bool)
    else:
        valid = weight > 0
        if f != 1:
            # 图像用面积插值缩小。只使用完全有证据的邻域，避免填补色参与判断。
            coverage = cv2.resize(
                valid.astype(np.float32), size, interpolation=cv2.INTER_AREA
            )
            valid = coverage >= 1 - 1e-6
    return lab, valid


def _distinct(lab: np.ndarray, valid: np.ndarray, ci, cj) -> bool:
    """两组颜色各自成片，且两者之间没有连续过渡时，保留低对比花纹。"""
    axis = (cj - ci) * _LAB_SCALE
    delta = (lab - ci) * _LAB_SCALE
    t = delta @ axis / float(axis @ axis)
    # 到连线的距离不超过两色间距一半的才算这一对的像素，别的颜色不参与。
    off = np.linalg.norm(delta - t[..., None] * axis, axis=-1)
    near = valid & (t > -0.5) & (t < 1.5) & (off <= np.sqrt(axis @ axis) / 2)
    if near.sum() < 2:
        return False
    if float(((t > 0.3) & (t < 0.7))[near].mean()) > MAX_BRIDGE:
        return False
    side = (t >= 0.5) & near
    if not side.any() or not (near & ~side).any():
        return False
    ones = cv2.boxFilter(side.astype(np.float32), -1, (5, 5), normalize=False)
    both = cv2.boxFilter(near.astype(np.float32), -1, (5, 5), normalize=False)
    share = ones[near] / both[near]
    # 分开计算，避免大面积底色让零星杂点也通过检查。
    right = side[near]
    return min(share[right].mean(), 1 - share[~right].mean()) >= MIN_COHERENCE


def _merge(groups: list, cell: np.ndarray, weight: np.ndarray | None) -> list:
    """每次只合并最接近且未分开的两组，更新颜色中心和占比后重新判断。"""
    view = None
    while len(groups) > 1:
        pairs = sorted(
            (_lab_dist(groups[i][0], groups[j][0]), i, j)
            for i in range(len(groups))
            for j in range(i + 1, len(groups))
        )
        for d, i, j in pairs:
            if d >= MERGE_DELTA_E:
                return groups
            (ci, ni), (cj, nj) = groups[i], groups[j]
            if d >= NOISE_DELTA_E:
                if view is None:
                    view = _split_view(cell, weight)
                if _distinct(*view, ci, cj):
                    continue
            groups[i] = [(ci * ni + cj * nj) / (ni + nj), ni + nj]
            groups.pop(j)
            break
        else:
            return groups
    return groups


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
    groups = _merge(groups, cell, weight)

    total = sum(n for _, n in groups)
    out = []
    for center, n in sorted(groups, key=lambda g: -g[1]):
        lab_px = np.clip(center, 0, 255).astype(np.uint8).reshape(1, 1, 3)
        rgb = cv2.cvtColor(lab_px, cv2.COLOR_LAB2RGB).reshape(3)
        out.append(_swatch(rgb, n / total))
    if weight is not None and len(out) == 2:
        # 两色花回里，抽样聚类与点选前的中值滤波可能给出相反的底色。
        # 用最终色值重新统计可观察区域，避免整片母题被判为底色。
        observed = weight > 0
        labels = quantize(cell, [s["hex"] for s in out], observed=observed)
        counts = np.bincount(labels[observed], minlength=2)
        if counts.min() > 0:
            for swatch, count in zip(out, counts, strict=True):
                swatch["share"] = round(float(count / counts.sum()), 4)
            out.sort(key=lambda swatch: -swatch["share"])
    return out
