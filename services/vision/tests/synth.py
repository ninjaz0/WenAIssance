"""合成已知晶格的纹样图，用于测试解纹。"""

import cv2
import numpy as np

from app.vision.geom import cross

S = 16  # cv2 绘图的亚像素位数 4 → 16 倍


def _motif(rng: np.random.Generator, size: float) -> list[tuple]:
    """一个不对称的母题：几个椭圆和一个多边形，相对晶格点的偏移。"""
    prims = []
    for _ in range(3):
        cx, cy = rng.uniform(-0.25, 0.25, 2) * size
        ax, ay = rng.uniform(0.06, 0.16, 2) * size
        ang = rng.uniform(0, 180)
        color = tuple(int(c) for c in rng.integers(30, 230, 3))
        prims.append(("ellipse", (cx, cy, ax, ay, ang), color))
    pts = rng.uniform(-0.2, 0.2, (5, 2)) * size
    prims.append(("poly", pts, tuple(int(c) for c in rng.integers(30, 230, 3))))
    return prims


def _draw(img, prims, ox, oy):
    for kind, geo, color in prims:
        if kind == "ellipse":
            cx, cy, ax, ay, ang = geo
            center = (int(round((ox + cx) * S)), int(round((oy + cy) * S)))
            axes = (int(round(ax * S)), int(round(ay * S)))
            cv2.ellipse(img, center, axes, ang, 0, 360, color, -1, cv2.LINE_AA, 4)
        else:
            pts = np.round((geo + [ox, oy]) * S).astype(np.int32)
            cv2.fillPoly(img, [pts], color, cv2.LINE_AA, 4)


def pattern(
    a: tuple[float, float],
    b: tuple[float, float],
    size: tuple[int, int] = (1400, 950),
    angle: float = 0.0,
    noise: float = 6.0,
    damage: float = 0.0,
    seed: int = 1,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """返回 (BGR 图, 图中的 a, 图中的 b)。angle 为逆时针旋转度数。"""
    rng = np.random.default_rng(seed)
    a, b = np.asarray(a, float), np.asarray(b, float)
    w, h = size
    pad = int(np.hypot(w, h)) + 2 * int(max(np.hypot(*a), np.hypot(*b)))
    canvas = np.full((pad, pad, 3), rng.integers(60, 200, 3), np.uint8)
    prims = _motif(rng, min(np.hypot(*a), np.hypot(*b)))
    prims2 = _motif(rng, 0.5 * min(np.hypot(*a), np.hypot(*b)))
    off2 = 0.31 * a + 0.43 * b
    n = int(pad / min(np.hypot(*a), abs(cross(a, b)) / np.hypot(*a))) + 4
    c0 = np.array([pad / 2, pad / 2])
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            p = c0 + i * a + j * b
            if -pad * 0.1 < p[0] < pad * 1.1 and -pad * 0.1 < p[1] < pad * 1.1:
                _draw(canvas, prims, *p)
                _draw(canvas, prims2, *(p + off2))
    m = cv2.getRotationMatrix2D((pad / 2, pad / 2), angle, 1.0)
    canvas = cv2.warpAffine(canvas, m, (pad, pad), flags=cv2.INTER_LINEAR)
    x0, y0 = (pad - w) // 2, (pad - h) // 2
    img = canvas[y0 : y0 + h, x0 : x0 + w].astype(np.float32)
    rot = m[:, :2]
    if noise:
        img += rng.normal(0, noise, img.shape)
    out = np.clip(img, 0, 255).astype(np.uint8)
    if damage:
        covered = 0.0
        while covered < damage:
            cx, cy = rng.uniform(0, w), rng.uniform(0, h)
            r = rng.uniform(0.03, 0.08) * min(w, h)
            cv2.circle(out, (int(cx), int(cy)), int(r), (40, 70, 90), -1, cv2.LINE_AA)
            covered += np.pi * r * r / (w * h)
    return out, rot @ a, rot @ b


def tiled_texture(
    a: tuple[float, float],
    b: tuple[float, float],
    size: tuple[int, int],
    seed: int = 1,
    noise: float = 4.0,
) -> np.ndarray:
    """灰度图：一块随机平滑纹理按晶格 (a, b) 铺满画面，花回里处处有纹理。"""
    rng = np.random.default_rng(seed)
    base = rng.integers(0, 255, (256, 256)).astype(np.float32)
    # 先铺 3×3 再模糊、取中间一块，纹理块首尾相接，花回边界上没有人为的断口。
    base = cv2.GaussianBlur(np.tile(base, (3, 3)), (0, 0), 3)[256:512, 256:512]
    base = (base - base.mean()) / base.std() * 40 + 128
    w, h = size
    ys, xs = np.mgrid[0:h, 0:w].astype(float)
    inv = np.linalg.inv(np.array([a, b], float).T)
    s, t = inv @ np.stack([xs.ravel(), ys.ravel()])
    u = (np.mod(s, 1) * 256).astype(int) % 256
    v = (np.mod(t, 1) * 256).astype(int) % 256
    img = base[v, u].reshape(h, w) + rng.normal(0, noise, (h, w))
    return np.clip(img, 0, 255).astype(np.uint8)


def row_bands(
    period: int, size: tuple[int, int], band: int = 175, seed: int = 1
) -> np.ndarray:
    """灰度图：每条横带沿 x 以 period 重复，各条横带内容互不相同，竖向没有重复。"""
    rng = np.random.default_rng(seed)
    w, h = size
    out = np.zeros((h, w), np.float32)
    for y0 in range(0, h, band):
        tile = rng.integers(0, 255, (band, period)).astype(np.float32)
        tile = cv2.GaussianBlur(tile, (0, 0), 3)
        tile = (tile - tile.mean()) / tile.std() * 40 + 128
        strip = np.tile(tile, (1, w // period + 2))[:, :w]
        out[y0 : y0 + band] = strip[: h - y0]
    out += rng.normal(0, 4, out.shape)
    return np.clip(out, 0, 255).astype(np.uint8)


def same_lattice(a1, b1, a2, b2, tol: float = 0.08) -> bool:
    """两组基向量是否张成同一个晶格。"""
    t = np.array([a1, b1], float)
    f = np.array([a2, b2], float)
    try:
        m = t @ np.linalg.inv(f)
    except np.linalg.LinAlgError:
        return False
    r = np.round(m)
    return bool(np.abs(m - r).max() < tol and abs(round(np.linalg.det(r))) == 1)


def lab_image(lab: np.ndarray) -> np.ndarray:
    """按原始尺度的 Lab（L 0-100）生成 BGR 图。"""
    bgr = cv2.cvtColor(lab.astype(np.float32), cv2.COLOR_LAB2BGR)
    return np.clip(np.rint(bgr * 255), 0, 255).astype(np.uint8)


LOW_GROUND = (40.0, 6.8, 18.5)  # 接近 Met 44121 的褐色底
LOW_MOTIF = (46.0, 11.5, 27.5)  # 同色系、略亮略黄的花纹，色差约 11.7


def low_contrast_cell(
    w: int = 130, h: int = 160, noise: float = 1.5, seed: int = 3
) -> np.ndarray:
    """低对比的循环单元：褐底上两朵同色系的花纹，边缘模糊并带织物噪声。

    花纹和底色的色差介于噪声与明显不同色之间，k-means 会在模糊边缘上
    分出若干过渡色。一朵花纹跨右边界，平铺后应完整。
    """
    motif = np.zeros((h, w), np.uint8)
    cv2.ellipse(motif, (40, 45), (30, 18), 15, 0, 360, 1, -1)
    cv2.ellipse(motif, (w - 10, 118), (28, 20), -20, 0, 360, 1, -1)
    cv2.ellipse(motif, (-10, 118), (28, 20), -20, 0, 360, 1, -1)
    t = cv2.GaussianBlur(motif.astype(np.float32), (0, 0), 2.0)[..., None]
    lab = (1 - t) * np.array(LOW_GROUND) + t * np.array(LOW_MOTIF)
    img = lab_image(lab).astype(np.float32)
    img += np.random.default_rng(seed).normal(0, noise, img.shape)
    return np.clip(np.rint(img), 0, 255).astype(np.uint8)
