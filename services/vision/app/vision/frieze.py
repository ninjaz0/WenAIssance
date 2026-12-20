"""二方连续。只有顺带方向是周期边界，不能把带高当作第二个平移周期。"""

from dataclasses import dataclass

import cv2
import numpy as np

from .cell import RectCell, stack_cell
from .lattice import (
    MIN_OVERLAP,
    MIN_PERIODS,
    SEARCH_LONG_SIDE,
    Lattice,
    _overlap_score,
    autocorr,
    find_peaks,
    refine,
)
from .symmetry import AMBIGUOUS

# 至少看到三个花回（容许峰位、缩放取整误差），可以交叉核对平移一格和两格。
MIN_COPIES = 2.95


def _length(v):
    return float(np.hypot(*v))


def _signal(gray):
    g = cv2.GaussianBlur(gray.astype(np.float32), (0, 0), 1)
    return g - g.mean()


def _band_mask(gray):
    """只剔除围住整条带饰的纯色衬底。要求前景为近似实心的细长矩形。"""
    bg = int(gray[0, 0])
    if any(abs(int(p) - bg) > 3 for p in (gray[-1, 0], gray[0, -1], gray[-1, -1])):
        return None
    mask = (cv2.absdiff(gray, bg) > 5).astype(np.uint8)
    if not 0.05 < mask.mean() < 0.8:
        return None
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    contour = max(contours, key=cv2.contourArea)
    _, dims, _ = cv2.minAreaRect(contour)
    area = dims[0] * dims[1]
    if min(dims) < 16 or max(dims) < 2 * min(dims) or area < 0.05 * gray.size:
        return None
    if cv2.contourArea(contour) < 0.85 * area or mask.sum() > area * 1.05:
        return None
    mask.fill(0)
    cv2.drawContours(mask, [contour], -1, 1, cv2.FILLED)
    return cv2.erode(mask, np.ones((3, 3), np.uint8))


def periods(gray: np.ndarray, wallpaper: Lattice | None) -> list[Lattice]:
    """验证原周期和两倍位移。已有两条可靠格向时，优先保留二维候选。"""
    h, w = gray.shape
    k = min(1, SEARCH_LONG_SIDE / max(h, w))
    size = (round(w * k), round(h * k))
    if min(size) < 16:
        return []
    f = np.array(size) / [w, h]
    inside = _band_mask(gray)
    if inside is not None:
        gray = np.where(inside, gray, round(cv2.mean(gray, mask=inside)[0])).astype(
            np.uint8
        )
    z = _signal(cv2.resize(gray, size, interpolation=cv2.INTER_AREA))
    if wallpaper is not None:
        a, b = wallpaper.a * f, wallpaper.b * f
        axes = [_overlap_score(z, v) for v in (a, b)]
        # 只看到一行半到两行时，次轴走不了两格。分别核对两轴和两条
        # 对角在三段重叠区的相关，避免把单个角点或带边当成整面重复。
        span = max(np.max(abs(v) / size) for v in (a, b))
        # 带宽还不及沿带方向的一个花回时，镜像边缘会整段重合，
        # 此时沿两轴都要有强证据，不能仅凭局部相似升为二维。
        narrow = min(size) < _length((a, b)[np.argmax(axes)])
        if (
            0.5 < span <= 1 / MIN_PERIODS
            and ((not narrow and max(axes) < 0.95) or min(axes) >= 0.8)
            and all(_overlap_score(z, v, 3) >= 0.25 for v in (a, b, a + b, a - b))
        ):
            return []
        # 透视常使两轴峰值悬殊。已有二维解要用原图的两个对角复核。
        # 一轴近乎无损时，带边局部重合也会抬高对角分数。此时要求
        # 弱轴本身足够强，或能再平移一格。
        if min(axes) > 0.95 or (
            span <= 0.5
            and min(axes) >= 0.2
            and (
                max(axes) < 0.95
                or min(axes) >= 0.8
                or _overlap_score(z, 2 * (a, b)[np.argmin(axes)]) >= 0.3
            )
            and min(_overlap_score(z, v) for v in (a + b, a - b)) >= 0.1
        ):
            return []

    acf, _ = autocorr(z, np.ones_like(z), MIN_OVERLAP)
    peaks = find_peaks(acf, max(5, 8 * k), limit=48)
    # 近邻和倍周期都要在实际重叠区域复核，不能只靠静止的布边或背景抬高相关性。
    matches = []
    for v, value in peaks:
        if value < 0.35 or np.max(abs(v) / size) > 1 / MIN_COPIES:
            continue
        first, second = (_overlap_score(z, n * v) for n in (1, 2))
        if first < 0.6 or second < 0.45:
            continue
        score = (first + second) / 2
        # 两个相隔半周期的块若几乎没有区别，优先验证更短的花回。
        if first - _overlap_score(z, v / 2) < 0.04:
            continue
        matches.append((v, score, second))
    if not matches:
        return []
    top = max(score for _, score, _ in matches)
    v, score, second = min(
        (row for row in matches if row[1] >= top - 0.035),
        key=lambda row: _length(row[0]),
    )
    # 近乎无损的平移，其另一格向也应接近无损。带边的一小段镜像重合不能
    # 当作第二方向：跟常规二维搜索一样，至少要能看到 1.5 个周期。
    normal = np.array([-v[1], v[0]]) / _length(v)
    comparable = max(0.88 * score, 2 * score - 1.05)
    if wallpaper is not None and min(axes) >= comparable:
        return []
    for q, value in peaks:
        if value < 0.25 or abs(q @ normal) < 5:
            continue
        span = np.max(abs(q) / size)
        if span > 1 / MIN_PERIODS:
            continue
        support = _overlap_score(z, q)
        # 原晶格也可能取到倍周期。允许透视使第二方向得分降低，但必须
        # 在近邻、两倍位移和两个对角同时有证据。原方向接近无损时从严。
        if (
            wallpaper is not None
            and span <= 1 / MIN_COPIES
            and support >= max(0.3, 2 * score - 1.5)
            and _overlap_score(z, 2 * q) >= 0.2
            and min(_overlap_score(z, q + v), _overlap_score(z, q - v)) >= 0.2
        ):
            return []
        if (
            support >= comparable
            and min(_overlap_score(z, q + v), _overlap_score(z, q - v)) >= 0.75 * score
        ):
            return []

    full = _signal(gray)
    acf, frac = autocorr(full, np.ones_like(full))
    a = refine(acf, frac, v / f, 2 / k)
    if _length(a) < 7.95 or np.max(abs(a) / [w, h]) > 1 / MIN_COPIES:
        return []
    # 水平方向向右，竖直方向向下。消掉浮点误差，避免转正时丢掉一行。
    a[abs(a) < 0.06] = 0
    if a[np.argmax(abs(a))] < 0:
        a = -a
    a = np.round(a, 2)
    out = [Lattice(a, np.zeros(2), min(1.0, score))]
    if second >= 0.55 and np.max(abs(a) / [w, h]) <= 0.25:
        out.append(Lattice(2 * a, np.zeros(2), min(1.0, second, score)))
    return out


@dataclass
class Symmetry:
    group: str | None
    confidence: float
    ops: list[dict]
    # 原点要对齐纹谱引擎的镜像轴或半转中心。横向循环移位，纵向只裁两侧的共同部分。
    phase: float = 0
    trim: int = 0


# packages/wenpu 的 friezeGroups：v 垂直带向，h 平行带向，g 沿带滑移半周期。
GROUPS = {
    "": "p1",
    "v": "p1m1",
    "h": "p11m",
    "g": "p11g",
    "r": "p2",
    "vhr": "p2mm",
    "vgr": "p2mg",
}


def symmetry(cell: np.ndarray, consistency: float | None) -> Symmetry:
    """彩色互相关。x 循环，y 补零，反射轴/半转中心为最佳平移的一半。"""
    height, width = cell.shape[:2]
    size = (min(width, 256), min(height, 256))
    w, h = size
    z = cv2.resize(cell, size, interpolation=cv2.INTER_AREA).astype(np.float32)
    z -= z.mean(axis=(0, 1))
    energy = float((z * z).sum())
    if energy < 1 or consistency is None or consistency < 0.55:
        return Symmetry(None, 0, [])

    def fft(t):
        return np.fft.rfft2(t, s=(2 * h, w), axes=(0, 1))

    ref = fft(z)
    shifts = np.arange(-(h // 5), h // 5 + 1)

    def correlation(t, *, flip_y=False):
        spectrum = (ref * fft(t).conj()).sum(axis=2)
        corr = np.fft.irfft2(spectrum, s=(2 * h, w))[shifts]
        if not flip_y:
            return corr / energy
        # 反向叠放后两侧共同可见行的能量相等。重叠不足八成的局部相似不算对称。
        prefix = np.r_[0, np.cumsum((z * z).sum(axis=(1, 2)))]
        visible = prefix[h + np.minimum(shifts, 0)] - prefix[np.maximum(shifts, 0)]
        return corr / np.maximum(visible[:, None], 0.8 * energy)

    def detect(values):
        i, j = np.unravel_index(int(np.argmax(values)), values.shape)
        x = (j + w / 2) % w - w / 2
        return (
            float(min(1, values[i, j])),
            x * width / w / 2,
            round(shifts[i] * height / h),
        )

    # 垂直镜像不能上下滑移，平行镜像和滑移不能自由选 x 相位。
    vertical = correlation(z[:, ::-1])[len(shifts) // 2]
    horizontal = correlation(z[::-1], flip_y=True)
    glide = horizontal[:, w // 2 : (w + 1) // 2 + 1].mean(axis=1)
    tests = {
        "v": (
            float(min(1, vertical.max())),
            ((int(vertical.argmax()) + w / 2) % w - w / 2) * width / w / 2,
            0,
        ),
        "h": detect(horizontal[:, :1]),
        "g": detect(glide[:, None]),
        "r": detect(correlation(z[::-1, ::-1], flip_y=True)),
    }
    threshold = max(0.72, min(0.88, consistency - 0.1))
    passed = "".join(key for key, (s, _, _) in tests.items() if s >= threshold)
    margin = min(abs(s - threshold) for s, _, _ in tests.values())
    group = GROUPS.get(passed) if margin >= AMBIGUOUS else None
    phase = (
        tests["v" if "v" in passed else "r"][1] if "v" in passed or "r" in passed else 0
    )
    trim = next((tests[key][2] for key in passed if key != "v"), 0)
    if group in ("p2mm", "p2mg"):
        # 两轴交点是半转中心，滑移时顺带方向还要错开四分之一周期。
        _, x, dy = tests["r"]
        dx = x - phase - (width / 4 if "g" in passed else 0)
        if (
            abs((dx + width / 4) % (width / 2) - width / 4) > 0.03 * width
            or abs(dy - trim) > 0.04 * height
        ):
            group = None
    if group is None:
        phase = trim = 0

    ops = []
    for key in passed:
        score, x, dy = tests[key]
        center = [(width / 2 + x - phase) % width, (height + dy) / 2 - max(0, trim)]
        if key == "r":
            ops.append({"type": "rot2", "score": score, "center": center})
        else:
            ops.append(
                {
                    "type": "glide" if key == "g" else "mirror",
                    "score": score,
                    "axis": {"point": center, "dir": [0, 1] if key == "v" else [1, 0]},
                }
            )
    confidence = min(consistency, 0.5 + margin / 0.6, 1.0) if group else 0
    return Symmetry(group, round(float(confidence), 3), ops, phase, trim)


def extract(work, a, *, primitive=True):
    """把 a 转到水平，只沿 a 折叠。在中央保留放得下完整花回的一段带宽。"""
    bounds = np.array(work.shape[1::-1])
    pitch = _length(a)
    u = a / pitch
    v = np.array([-u[1], u[0]])
    width = round(pitch)
    height = int(min((bounds - 1.5 * abs(a)) / np.maximum(abs(v), 1e-9)) + 1e-6)
    if width < 8 or height < 8:
        raise ValueError("框选区域里放不下一条完整的带饰")
    length = round((abs(u) @ bounds) * width / pitch)
    basis = np.column_stack((a / width, v))
    offset = (bounds - 1 - basis @ [length - 1, height - 1]) / 2
    matrix = np.column_stack((basis, offset))
    flags = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
    img = cv2.warpAffine(work, matrix, (length, height), flags=flags)
    coverage = cv2.warpAffine(
        np.ones(work.shape[:2], np.float32), matrix, (length, height), flags=flags
    )
    inside = _band_mask(cv2.cvtColor(work, cv2.COLOR_BGR2GRAY))
    if inside is not None:
        valid = cv2.warpAffine(inside, matrix, (length, height), flags=flags)
        counts = valid.sum(axis=1)
        rows = np.flatnonzero(counts > 0.8 * counts.max())
        if len(rows) >= 8:
            sl = slice(rows[0], rows[-1] + 1)
            img, coverage = img[sl], valid[sl]
            height = len(img)
            offset = offset + basis[:, 1] * rows[0]
    rc = RectCell(0, np.array([width, 0]), np.array([0, height]), "rect", True)
    result = stack_cell(img, coverage >= 0.999, rc)
    cell = result["cell"]
    # 手动选倍周期时，半周期平移已成立，不能把它误作新的滑移或镜像。
    found = (
        symmetry(cell, result["consistency"]) if primitive else Symmetry(None, 0, [])
    )
    y0 = max(0, found.trim)
    for key in ("cell", "evidence"):
        strip = result[key][y0 : height + min(0, found.trim)]
        if found.phase:
            strip = cv2.warpAffine(
                strip.astype(np.float32),
                np.float64([[1, 0, found.phase], [0, 1, 0]]),
                (width, len(strip)),
                flags=flags
                if key == "cell"
                else cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
                borderMode=cv2.BORDER_WRAP,
            ).astype(strip.dtype)
        result[key] = strip
    i = round((length / 2 - found.phase) / width - 0.5)
    origin = offset + basis @ [i * width + found.phase, y0]

    def to_work(point, direction):
        return basis @ point + (0 if direction else origin)

    return result, found, to_work


def fundamental(cell, group):
    """按引擎操作分割互不重叠的基本区域。奇数边用两倍像素表达半像素边界。"""
    nx = 1 if group in (None, "p1", "p11m") else 2
    ny = 2 if group in ("p11m", "p2mm", "p2mg") else 1
    h, w = cell.shape[:2]
    if w % nx or h % ny:
        cell = cv2.resize(cell, (2 * w, 2 * h), interpolation=cv2.INTER_NEAREST)
        h, w = cell.shape[:2]
    return cell[: h // ny, : w // nx], nx, ny
