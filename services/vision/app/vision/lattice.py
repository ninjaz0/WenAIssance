"""晶格候选（PLAN 8.1 第 3 到 5 步）。

1. 在缩小到 512 像素的图上算带掩膜的归一化自相关，找峰。
2. 峰两两组合成基向量对，约化后去重，按"晶格节点上的平均自相关"打分。
3. 得分不低于最高分 85% 的候选里取面积最小的，避开倍周期；半周期因为节点落在低谷，得分自然低。
4. 前三候选 = 最优解 + 它的半周期、倍周期变体里得分最高的两个。
5. 在全分辨率的自相关上用高倍节点精修基向量。
"""

from dataclasses import dataclass

import cv2
import numpy as np

from .geom import cross

SEARCH_LONG_SIDE = 512
MIN_OVERLAP = 0.3


@dataclass
class Lattice:
    a: np.ndarray  # 工作图像素
    b: np.ndarray
    score: float

    @property
    def area(self) -> float:
        return abs(cross(self.a, self.b))


def prepare(gray: np.ndarray, mask: np.ndarray, blur: float) -> np.ndarray:
    """去光照梯度、轻度平滑、按掩膜标准化。"""
    g = gray.astype(np.float32)
    if blur > 0:
        g = cv2.GaussianBlur(g, (0, 0), blur)
    sigma = max(gray.shape) / 12
    g = g - cv2.GaussianBlur(g, (0, 0), sigma)
    m = mask > 0
    if m.sum() < 16:
        return np.zeros_like(g)
    g = np.where(m, g - g[m].mean(), 0).astype(np.float32)
    # 局部对比度归一：污渍、反光这类大块异常按面积而不是按反差影响自相关
    local = np.sqrt(cv2.GaussianBlur(g * g, (0, 0), max(2.0, min(gray.shape) / 40)))
    floor = float(np.median(local[m])) + 1e-6
    g = g / np.maximum(local, floor)
    g = np.where(m, np.clip(g, -3, 3), 0)
    g = np.where(m, g - g[m].mean(), 0)
    return g.astype(np.float32)


def autocorr(z: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """带掩膜的归一化自相关。返回 (acf, 重叠比例)，零位移在中心。"""
    h, w = z.shape
    m = (mask > 0).astype(np.float32)
    fh, fw = cv2.getOptimalDFTSize(2 * h - 1), cv2.getOptimalDFTSize(2 * w - 1)
    fz = np.fft.rfft2(z, s=(fh, fw))
    fm = np.fft.rfft2(m, s=(fh, fw))
    num = np.fft.irfft2(fz * np.conj(fz), s=(fh, fw))
    cnt = np.fft.irfft2(fm * np.conj(fm), s=(fh, fw))
    total = max(m.sum(), 1.0)
    var = float((z * z).sum()) / total
    acf = num / np.maximum(cnt, 1.0) / (var + 1e-9)
    frac = cnt / total
    acf = np.fft.fftshift(acf)
    frac = np.fft.fftshift(frac)
    cy, cx = fh // 2, fw // 2
    acf = acf[cy - h + 1 : cy + h, cx - w + 1 : cx + w]
    frac = frac[cy - h + 1 : cy + h, cx - w + 1 : cx + w]
    acf = np.where(frac >= MIN_OVERLAP, acf, 0).astype(np.float32)
    return acf, frac.astype(np.float32)


def _center(acf: np.ndarray) -> np.ndarray:
    return np.array([(acf.shape[1] - 1) / 2, (acf.shape[0] - 1) / 2])


def _subpixel(acf: np.ndarray, x: int, y: int) -> np.ndarray:
    def off(m1, c, p1):
        d = m1 - 2 * c + p1
        return 0.0 if abs(d) < 1e-9 else float(np.clip(0.5 * (m1 - p1) / d, -0.5, 0.5))

    h, w = acf.shape
    if 0 < x < w - 1 and 0 < y < h - 1:
        return np.array(
            [
                x + off(acf[y, x - 1], acf[y, x], acf[y, x + 1]),
                y + off(acf[y - 1, x], acf[y, x], acf[y + 1, x]),
            ]
        )
    return np.array([float(x), float(y)])


def find_peaks(
    acf: np.ndarray, min_dist: float, limit: int = 30
) -> list[tuple[np.ndarray, float]]:
    """返回半平面内的峰：(位移向量, 值)，按值降序。"""
    dil = cv2.dilate(acf, np.ones((5, 5), np.uint8))
    ys, xs = np.nonzero((acf >= dil) & (acf > 0.1))
    c = _center(acf)
    out = []
    for x, y in zip(xs, ys, strict=True):
        d = _subpixel(acf, int(x), int(y)) - c
        if np.hypot(*d) < min_dist:
            continue
        if d[1] < -0.5 or (abs(d[1]) <= 0.5 and d[0] <= 0):
            continue
        out.append((d, float(acf[y, x])))
    out.sort(key=lambda t: -t[1])
    return out[:limit]


def reduce_basis(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """拉格朗日约化，得到最短的一对基向量。"""
    a, b = a.astype(float), b.astype(float)
    for _ in range(32):
        if a @ a > b @ b:
            a, b = b, a
        mu = round(float(a @ b) / float(a @ a))
        if mu == 0:
            break
        b = b - mu * a
    if a[0] < 0 or (abs(a[0]) < 1e-9 and a[1] < 0):
        a = -a
    if cross(a, b) < 0:
        b = -b
    return a, b


def lattice_score(
    acf: np.ndarray, frac: np.ndarray, a: np.ndarray, b: np.ndarray, span: int = 3
) -> float:
    """晶格节点上自相关的平均值。节点不足 4 个时返回 -1。"""
    c = _center(acf)
    h, w = acf.shape
    vals = []
    for i in range(-span, span + 1):
        for j in range(-span, span + 1):
            if j < 0 or (j == 0 and i <= 0):
                continue
            p = c + i * a + j * b
            x, y = int(round(p[0])), int(round(p[1]))
            if not (1 <= x < w - 1 and 1 <= y < h - 1) or frac[y, x] < MIN_OVERLAP:
                continue
            vals.append(float(acf[y - 1 : y + 2, x - 1 : x + 2].max()))
    return float(np.mean(vals)) if len(vals) >= 4 else -1.0


def candidates(acf: np.ndarray, frac: np.ndarray, min_dist: float) -> list[Lattice]:
    peaks = find_peaks(acf, min_dist)
    seen: dict[tuple, Lattice] = {}
    min_area = min_dist * min_dist * 0.5
    for i, (p, _) in enumerate(peaks):
        for q, _ in peaks[i + 1 :]:
            if abs(cross(p, q)) < min_area:
                continue
            a, b = reduce_basis(p, q)
            key = (round(a[0] / 2), round(a[1] / 2), round(b[0] / 2), round(b[1] / 2))
            if key in seen:
                continue
            seen[key] = Lattice(a, b, lattice_score(acf, frac, a, b))
    return [lat for lat in seen.values() if lat.score > 0]


def pick_best(cands: list[Lattice], tolerance: float = 0.85) -> Lattice | None:
    if not cands:
        return None
    top = max(c.score for c in cands)
    good = [c for c in cands if c.score >= tolerance * top]
    return min(good, key=lambda c: (round(c.area, 1), -c.score))


def variants(best: Lattice, acf, frac, min_dist: float) -> list[Lattice]:
    """最优解的半周期和倍周期版本。"""
    a, b = best.a, best.b
    raw = [(a / 2, b), (a, b / 2), ((a + b) / 2, b), (2 * a, b), (a, 2 * b)]
    out = []
    for va, vb in raw:
        if min(np.hypot(*va), np.hypot(*vb)) < min_dist * 0.5:
            continue
        ra, rb = reduce_basis(va, vb)
        out.append(Lattice(ra, rb, lattice_score(acf, frac, ra, rb)))
    out.sort(key=lambda c: -c.score)
    return out


def refine(
    acf_full: np.ndarray, frac_full: np.ndarray, v: np.ndarray, radius: float
) -> np.ndarray:
    """在全分辨率自相关上，用尽量高倍的节点精修一个基向量。"""
    c = _center(acf_full)
    h, w = acf_full.shape
    best = v
    for k in range(1, 6):
        p = c + k * best
        x0, y0 = int(round(p[0])), int(round(p[1]))
        r = int(np.ceil(radius)) + 1
        if not (r <= x0 < w - r and r <= y0 < h - r) or frac_full[y0, x0] < MIN_OVERLAP:
            break
        win = acf_full[y0 - r : y0 + r + 1, x0 - r : x0 + r + 1]
        dy, dx = np.unravel_index(int(np.argmax(win)), win.shape)
        x, y = x0 - r + int(dx), y0 - r + int(dy)
        if acf_full[y, x] < 0.2:
            break
        cand = (_subpixel(acf_full, x, y) - c) / k
        if np.hypot(*(cand - best)) > radius / k + 1 or np.hypot(
            *cand
        ) < 0.5 * np.hypot(*v):
            break
        best = cand
        radius = 1.5
    return best


def search(gray: np.ndarray, mask: np.ndarray) -> tuple[list[Lattice], dict]:
    """返回前三候选（工作图像素）和调试信息。"""
    h, w = gray.shape
    f = min(1.0, SEARCH_LONG_SIDE / max(h, w))
    small = cv2.resize(
        gray, (max(1, round(w * f)), max(1, round(h * f))), interpolation=cv2.INTER_AREA
    )
    small_mask = cv2.resize(
        mask, (small.shape[1], small.shape[0]), interpolation=cv2.INTER_NEAREST
    )
    acf, frac = autocorr(prepare(small, small_mask, 1.0), small_mask)
    min_dist = max(8.0, 0.03 * min(small.shape))
    cands = candidates(acf, frac, min_dist)
    best = pick_best(cands)
    if best is None:
        return [], {"peaks": 0}
    ranked = [best] + [v for v in variants(best, acf, frac, min_dist)][:2]

    acf_full, frac_full = autocorr(prepare(gray, mask, 1.5), mask)
    out = []
    for lat in ranked:
        a = refine(acf_full, frac_full, lat.a / f, 2.5 / f)
        b = refine(acf_full, frac_full, lat.b / f, 2.5 / f)
        if abs(cross(a, b)) < 0.8 * lat.area / f / f:
            a, b = lat.a / f, lat.b / f
        a, b = reduce_basis(a, b)
        if min(np.hypot(*a), np.hypot(*b)) < 8:
            continue
        out.append(Lattice(a, b, float(np.clip(lat.score, 0, 1))))
    return out, {"peaks": len(cands), "search_scale": f}
