"""整图解纹时保守地排除贴边的纯色背景（PLAN 8.1 第 2 步）。

用户画了矩形或四点框选时以用户为准，这里不介入。整图解纹时只认一种背景：
从图边连进来、颜色接近图边主色、本身几乎没有纹理的区域，例如拍摄时的衬板或画框外的墙面。

下列任一条不满足就不排除，返回 None，按整张图解纹：
1. 图边一圈至少一半像素属于同一种颜色（否则图边就是织物本身）；
2. 背景占整图 3% 到 60%；
3. 去掉背景后，最大一块织物的凸包盖住剩余部分的 95% 以上，且凸包至少占整图 40%；
4. 背景几乎都在织物外面：凸包以内的背景不超过凸包面积的 3%；
5. 织物与背景平均色差足够大，低对比时宁可不排除。

条件 3、4 防止把贴边的底色当背景：底色铺满织物时会钻进花纹之间，织物不再是完整的一块。
"""

import cv2
import numpy as np

BORDER = 0.02  # 图边取样宽度，占短边比例
COLOR_TOL = 10.0  # 与背景主色的 Lab 色差上限
FLAT_STD = 4.0  # 背景的局部亮度标准差上限（Lab 的 L，0–100）
MIN_SHARE, MAX_SHARE = 0.03, 0.6
MIN_CONTRAST = 12.0  # 织物与背景的平均 Lab 色差下限


def _lab(img: np.ndarray) -> np.ndarray:
    lab = cv2.cvtColor(img.astype(np.float32) / 255.0, cv2.COLOR_BGR2LAB)
    return lab


def background_mask(work: np.ndarray) -> tuple[np.ndarray, float] | None:
    """返回 (掩膜, 背景占比)。掩膜 1 为织物、0 为背景。证据不足时返回 None。"""
    h, w = work.shape[:2]
    if min(h, w) < 64:
        return None
    lab = _lab(work)
    b = max(2, round(BORDER * min(h, w)))
    ring = np.zeros((h, w), bool)
    ring[:b], ring[-b:], ring[:, :b], ring[:, -b:] = True, True, True, True
    ref = np.median(lab[ring], axis=0)
    near = np.linalg.norm(lab - ref, axis=2) < COLOR_TOL
    if near[ring].mean() < 0.5:
        return None
    light = lab[..., 0]
    mean = cv2.blur(light, (7, 7))
    std = np.sqrt(np.maximum(cv2.blur(light * light, (7, 7)) - mean * mean, 0))
    cand = (near & (std < FLAT_STD)).astype(np.uint8)
    # 只要与图边连通的部分
    n, labels = cv2.connectedComponents(cand, connectivity=4)
    edge_ids = np.unique(labels[ring & (cand > 0)])
    bg = np.isin(labels, edge_ids[edge_ids > 0])
    share = float(bg.mean())
    if not MIN_SHARE <= share <= MAX_SHARE:
        return None
    fabric = (~bg).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(fabric, connectivity=8)
    if n < 2:
        return None
    big = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    body = (labels == big).astype(np.uint8)
    # 用凸包而不是轮廓：织物贴边处若有和背景同色的底，会被误并进背景，
    # 凸包把这些缺口补回织物。凹形织物外侧的少量背景留在掩膜里，不影响找花回。
    hull = cv2.convexHull(cv2.findNonZero(body))
    filled = np.zeros_like(body)
    cv2.fillConvexPoly(filled, hull, 1)
    covered = int((filled & fabric).sum())
    if covered < 0.95 * fabric.sum() or filled.mean() < 1 - MAX_SHARE:
        return None
    if (bg & (filled > 0)).sum() > 0.03 * filled.sum():
        return None
    fabric_lab = lab[filled > 0]
    if np.linalg.norm(np.median(fabric_lab, axis=0) - ref) < MIN_CONTRAST:
        return None
    # 不再向内收边：局部标准差窗口已在布边外留了约 3 像素背景，宁可多留背景也不削织物
    return filled, float(1 - filled.mean())
