"""色卡：Lab 空间聚类，合并相近颜色，最多 8 色（PLAN 8.1 第 9 步）。

传统色名表 12/15 接入，之前 name 为 null。
"""

import cv2
import numpy as np

MAX_COLORS = 8
MERGE_DELTA_E = 12.0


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
        b, g, r = cv2.cvtColor(lab_px, cv2.COLOR_LAB2BGR).reshape(3)
        out.append(
            {
                "hex": f"#{int(r):02X}{int(g):02X}{int(b):02X}",
                "name": None,
                "approx": False,
                "share": round(n / total, 4),
            }
        )
    return out
