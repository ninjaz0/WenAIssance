"""晶格候选（PLAN 8.1 第 3 到 5 步）。

1. 在缩小到 512 像素的图上算带掩膜的归一化自相关，找峰。
2. 峰两两组合成基向量对，约化后去重，按"晶格节点上的平均自相关"打分。
3. 按"解释力"排序（PLAN 8.1 第 5 步）：自相关得分最高的几组，连同它们的半周期、倍周期变体，
   逐个把图按晶格折回一个单元，用一半重复块建模、在另一半上算能解释多少方差。
   半周期解释不了，倍周期训练块少一半会略低。取解释力不比最好的低 10%（且至少容许低 0.02）的候选里面积最小的。
4. 默认解不可靠时，在半分辨率上分别用轮廓、细纹、局部反差复查，要求两个方向和对角都能验证。
   前三候选 = 最优解 + 它的半周期、倍周期变体里解释力最高的两个。
5. 若仍无解，分别验证窄幅边缘的重合和低反差织纹的周期性。证据不足时保留工作图。
6. 常规解在全分辨率的自相关上用高倍节点精修基向量。
"""

from dataclasses import dataclass

import cv2
import numpy as np

from .cell import fits, normalize
from .geom import cross

SEARCH_LONG_SIDE = 512
MIN_OVERLAP = 0.3
DIAGONAL_OVERLAP = MIN_OVERLAP / 2  # 常规解只用来验证对角，窄边候选另做分段验证
MIN_SCORE = 0.25  # 默认候选的最低节点平均自相关
POOL = 8  # 参与解释力排序的自相关候选数
MIN_EXPLAIN = 0.05  # 留出块上解释的方差比例低于它，就不算找到了晶格
EXPLAIN_DROP = 0.1  # 解释力比最好值低不超过 max(0.02, 10%) 都算"没有明显下降"
MIN_PERIODS = 1.5  # 常规搜索在两个方向上要求的最少周期数
STRIPE_MIN_SCORE = 0.5  # 条纹底散花须在细节和原图上都有强自相关


@dataclass
class Lattice:
    a: np.ndarray  # 工作图像素
    b: np.ndarray
    score: float  # 晶格节点上的平均自相关
    explain: float | None = None  # 留出块上的解释力，见 explain()

    @property
    def area(self) -> float:
        return abs(cross(self.a, self.b))

    def fits_work(
        self,
        shape: tuple[int, int],
        scale: float | np.ndarray = 1.0,
        *,
        allow_approx: bool = False,
    ) -> bool:
        """有些斜格归一后要跨多个单元，矩形花回可能超出工作图。"""
        try:
            # 搜索期间保持严格筛选，避免过大的直取解挤掉原胞。
            # 只有在判断最终候选能否交给用户时才允许斜格近似。
            return fits(
                shape,
                normalize(
                    self.a / scale, self.b / scale, shape if allow_approx else None
                ),
            )
        except ValueError:
            return False


def prepare(gray: np.ndarray, mask: np.ndarray, blur: float) -> np.ndarray:
    """去光照梯度、轻度平滑、按掩膜标准化。"""
    g = gray.astype(np.float32)
    m = mask > 0
    if m.sum() < 16:
        return np.zeros_like(g)
    # 掩膜外（已知破损）先填有效区均值，免得滤波把破损的颜色抹进周围
    g = np.where(m, g, float(g[m].mean())).astype(np.float32)
    if blur > 0:
        g = cv2.GaussianBlur(g, (0, 0), blur)
    sigma = max(gray.shape) / 12
    g = g - cv2.GaussianBlur(g, (0, 0), sigma)
    g = np.where(m, g - g[m].mean(), 0).astype(np.float32)
    # 局部对比度归一：污渍、反光这类大块异常按面积而不是按反差影响自相关
    local = np.sqrt(cv2.GaussianBlur(g * g, (0, 0), max(2.0, min(gray.shape) / 40)))
    floor = float(np.median(local[m])) + 1e-6
    g = g / np.maximum(local, floor)
    g = np.where(m, np.clip(g, -3, 3), 0)
    g = np.where(m, g - g[m].mean(), 0)
    return g.astype(np.float32)


def autocorr(
    z: np.ndarray, mask: np.ndarray, min_overlap: float = MIN_OVERLAP
) -> tuple[np.ndarray, np.ndarray]:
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
    acf = np.where(frac >= min_overlap, acf, 0).astype(np.float32)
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
    acf: np.ndarray, min_dist: float, limit: int | None = 30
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


def _bases(peaks, min_dist: float):
    seen = set()
    min_area = min_dist * min_dist * 0.5
    for i, (p, _) in enumerate(peaks):
        for q, _ in peaks[i + 1 :]:
            if abs(cross(p, q)) < min_area:
                continue
            a, b = reduce_basis(p, q)
            key = (round(a[0] / 2), round(a[1] / 2), round(b[0] / 2), round(b[1] / 2))
            if key in seen:
                continue
            seen.add(key)
            yield a, b


def candidates(
    acf: np.ndarray, frac: np.ndarray, min_dist: float, *, peaks=None
) -> list[Lattice]:
    if peaks is None:
        peaks = find_peaks(np.where(frac >= MIN_OVERLAP, acf, 0), min_dist)
    out = []
    for a, b in _bases(peaks, min_dist):
        score = lattice_score(acf, frac, a, b)
        if score > 0:
            out.append(Lattice(a, b, score))
    return out


def _direct_candidate(peaks, acf, frac, min_dist) -> Lattice | None:
    """用最强峰直接构造解，避免真原胞因重复少或远处的倍周期而落选。"""
    if len(peaks) < 2:
        return None
    # 干净的图上，远处的二、三倍峰可能仅因采样误差更高。近似等高时优先取短位移。
    cutoff = min(peaks[1][1], 0.95 * peaks[0][1])
    strong = sorted((p for p in peaks if p[1] >= cutoff), key=lambda p: np.hypot(*p[0]))
    for a, b in _bases(strong[:2], min_dist):
        if np.hypot(*a) >= min_dist:
            score = _verified_score(acf, frac, a, b)
            if score >= MIN_SCORE:
                return Lattice(a, b, score)
    return None


def pick_best(cands: list[Lattice], tolerance: float = 0.85) -> Lattice | None:
    """自相关得分不低于最高分 85% 的候选里取面积最小的。"""
    if not cands:
        return None
    top = max(c.score for c in cands)
    good = [c for c in cands if c.score >= tolerance * top]
    return min(good, key=lambda c: (round(c.area, 1), -c.score))


def variants(best: Lattice, acf, frac, min_dist: float) -> list[Lattice]:
    """最优解的半周期和倍周期版本。

    倍周期的节点是原晶格节点的子集，自相关得分应与原晶格相同；节点太少算不出时沿用原得分。
    """
    a, b = best.a, best.b
    raw = [
        (a / 2, b, False),
        (a, b / 2, False),
        ((a + b) / 2, b, False),
        (2 * a, b, True),
        (a, 2 * b, True),
    ]
    out = []
    for va, vb, double in raw:
        if min(np.hypot(*va), np.hypot(*vb)) < min_dist * 0.5:
            continue
        ra, rb = reduce_basis(va, vb)
        score = lattice_score(acf, frac, ra, rb)
        if double and score < 0:
            score = best.score
        out.append(Lattice(ra, rb, score))
    out.sort(key=lambda c: -c.score)
    return out


def explain(
    z: np.ndarray,
    mask: np.ndarray,
    a: np.ndarray,
    b: np.ndarray,
    *,
    min_periods: float = MIN_PERIODS,
) -> float | None:
    """解释力：把每个像素按晶格坐标折回一个单元，分 2 折交叉验证的决定系数。

    重复块 (i, j) 按 i + j 的奇偶分两折，一折上按单元内位置分格求均值，预测另一折。
    有遮挡时再分别按行、列奇偶分组，汇总各次有对照样本的位置上的误差。
    格子边长取最短基向量的 1/8，限制在 0.75 到 2 像素之间，小周期也能分得开。
    返回被解释的方差比例。某个方向上不到 min_periods 个周期时返回 None。
    """
    m = np.array([a, b], float).T
    det = float(np.linalg.det(m))
    if abs(det) < 16:
        return None
    h, w = z.shape
    ys, xs = np.nonzero(mask)
    if len(xs) < 64:
        return None
    st = np.linalg.solve(m, np.stack([xs - w / 2, ys - h / 2]).astype(float))
    if np.ptp(st[0]) < min_periods or np.ptp(st[1]) < min_periods:
        return None
    i, j = np.floor(st[0]), np.floor(st[1])
    bin_px = float(np.clip(min(np.hypot(*a), np.hypot(*b)) / 8, 0.75, 2.0))
    na = max(3, round(float(np.hypot(*a)) / bin_px))
    nb = max(3, round(abs(det) / float(np.hypot(*a)) / bin_px))
    bins = np.minimum(((st[0] - i) * na).astype(int), na - 1) * nb + np.minimum(
        ((st[1] - j) * nb).astype(int), nb - 1
    )
    x = z[ys, xs].astype(float)
    # 遮挡可能集中在棋盘格的一侧，单用这一种分组会漏掉仍可互相验证的重复块。
    splits = (i + j,) if mask.all() else (i + j, i, j)
    mean = x.mean()
    sse = sst = 0.0
    for split in splits:
        fold = (split % 2).astype(int)
        for k in (0, 1):
            train = fold == k
            total = np.bincount(bins[train], x[train], na * nb)
            count = np.bincount(bins[train], None, na * nb)
            test = ~train & (count[bins] > 0)
            pred = total[bins[test]] / count[bins[test]]
            xt = x[test]
            sse += float(((xt - pred) ** 2).sum())
            sst += float(((xt - mean) ** 2).sum())
    return 1 - sse / sst if sst > 0 else None


def rank_by_explain(
    pool: list[Lattice], z: np.ndarray, mask: np.ndarray, k: np.ndarray
) -> list[Lattice]:
    """给候选算解释力（坐标按轴乘 k 换到 z 上），去重后按解释力降序。"""
    seen: set[tuple] = set()
    out = []
    for lat in pool:
        a, b = reduce_basis(lat.a, lat.b)
        key = tuple(np.round(np.r_[a, b] / 2).astype(int))
        if key in seen:
            continue
        seen.add(key)
        out.append(Lattice(a, b, lat.score, explain(z, mask, a * k, b * k)))
    out.sort(key=lambda c: -(c.explain if c.explain is not None else -9))
    return out


def pick_explained(scored: list[Lattice]) -> Lattice | None:
    """解释力没有明显下降的候选里取面积最小的。"""
    ok = [c for c in scored if c.explain is not None and c.explain >= MIN_EXPLAIN]
    if not ok:
        return None
    top = max(c.explain for c in ok)
    good = [c for c in ok if c.explain >= top - max(0.02, EXPLAIN_DROP * top)]
    return min(good, key=lambda c: (round(c.area, 1), -c.explain))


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


def _resize_masked(
    gray: np.ndarray, weight: np.ndarray, size: tuple[int, int]
) -> tuple[np.ndarray, np.ndarray]:
    """仅对有效面积求平均，保留覆盖率供下一次缩放使用。"""
    if size == gray.shape[::-1]:
        return gray, weight
    if np.all(weight == 1):
        return cv2.resize(gray, size, interpolation=cv2.INTER_AREA), np.ones(
            size[::-1], np.float32
        )
    coverage = cv2.resize(weight, size, interpolation=cv2.INTER_AREA)
    weighted = cv2.resize(gray * weight, size, interpolation=cv2.INTER_AREA)
    # 有效面积不足一半的像素不参与搜索，也不为下一级提供样本。
    coverage[coverage < 0.5] = 0
    mean = np.divide(
        weighted, coverage, out=np.zeros_like(weighted), where=coverage > 0
    )
    if np.issubdtype(gray.dtype, np.integer):
        np.rint(mean, out=mean)
    return mean.astype(gray.dtype, copy=False), coverage


def _signals(gray: np.ndarray, mask: np.ndarray):
    """在解释力用图上复查。按需计算，先看大轮廓，再去掉慢变底色，最后忽略明暗极性。"""
    yield prepare(gray, mask, 1.5)
    g = np.where(mask, gray.astype(np.float32) - gray[mask].mean(), 0).astype(
        np.float32
    )
    yield prepare(g - cv2.GaussianBlur(g, (0, 0), 3), mask, 0.75)
    mean = cv2.GaussianBlur(g, (0, 0), 2)
    variance = cv2.GaussianBlur(g * g, (0, 0), 2) - mean * mean
    yield prepare(np.sqrt(np.maximum(variance, 0)), mask, 0.5)


def _verified_score(acf, frac, a, b) -> float:
    """两个基向量都要有支持，防止单向重复把平均分抬高。

    各约两次重复时，沿轴平移能重叠一半，对角只剩约 1/4。只在已找到两轴后
    用小重叠区验证 a±b，不用它们找峰。常规节点不足时仍须四个方向全部通过。
    """
    center = _center(acf)
    h, w = acf.shape
    ring = []
    for i, v in enumerate((a, b, a + b, a - b)):
        x, y = np.rint(center + v).astype(int)
        if not (1 <= x < w - 1 and 1 <= y < h - 1):
            return -1.0
        if frac[y, x] < (MIN_OVERLAP if i < 2 else DIAGONAL_OVERLAP):
            return -1.0
        peak = float(acf[y - 1 : y + 2, x - 1 : x + 2].max())
        if peak < (0.2 if i < 2 else 0.1):
            return -1.0
        ring.append(peak)
    # 一条窄带反复平铺时，沿带宽的相关性接近 1，沿长边的偶然重合不能算第二个方向。
    if min(ring[:2]) < 0.5 * max(ring[:2]):
        return -1.0
    score = lattice_score(acf, frac, a, b)
    return float(np.mean(ring)) if score == -1.0 else score


def _stripe_basis(
    gray, valid, tangent, min_dist
) -> tuple[np.ndarray, np.ndarray] | None:
    """条纹底上的散花可能很淡。单独检查沿条纹变化的细节能否重复。"""
    # 用较小的核保留小纹样。只取明显偏离条纹法线的梯度，去掉硬边栅格化的阶梯。
    fine = cv2.GaussianBlur(gray, (7, 7), 1)
    dx = cv2.Sobel(fine, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(fine, cv2.CV_32F, 0, 1)
    tx, ty = tangent.astype(np.float32)
    along = tx * dx + ty * dy
    across = ty * dx - tx * dy
    # 只保留偏离法线约 22° 以外的分量。均方根低于法向的 0.5% 时视为量化误差，
    # 若连切向自身的 5% 都不足，则几乎全是随主边缘起伏的阶梯。
    detail = np.sign(along) * np.maximum(np.abs(along) - 0.4 * np.abs(across), 0)
    detail[~valid] = 0
    if np.sum(detail**2) <= max(
        0.005**2 * np.sum(across[valid] ** 2), 0.05**2 * np.sum(along[valid] ** 2)
    ):
        return None

    # 原图的自相关在条纹方向上是一整条脊。只在细节图上找离散峰，要求两轴及对角都成立。
    acf, frac = autocorr(detail, valid, DIAGONAL_OVERLAP)
    peaks = find_peaks(np.where(frac >= MIN_OVERLAP, acf, 0), min_dist, limit=None)
    # 等强的倍周期峰可能很多。先取近邻，避免远处的高峰把原胞挤掉。
    near = sorted(
        (p for p in peaks if p[1] >= STRIPE_MIN_SCORE), key=lambda p: np.hypot(*p[0])
    )
    for a, b in _bases(near[:4], min_dist):
        if (
            np.hypot(*a) >= min_dist
            and _verified_score(acf, frac, a, b) >= STRIPE_MIN_SCORE
        ):
            return a, b
    return None


def _gradient_structure(gray, mask, min_dist):
    """返回显著梯度方向数，以及有独立证据的条纹底散花晶格。"""
    # 斜条纹栅格化后的阶梯边缘会产生横向梯度。先在搜索图上平滑，
    # 只统计高斯核（半径 6）和 Sobel 核（半径 1）都未碰到破损或边框的像素。
    inside = (mask > 0).astype(np.uint8)
    valid = cv2.erode(inside, np.ones((15, 15), np.uint8), borderValue=0) > 0
    gray = gray.astype(np.float32, copy=False)
    smooth = np.count_nonzero(valid) >= 64
    if smooth:
        coarse = cv2.GaussianBlur(gray, (13, 13), 2)
        min_ratio = 0.005  # 次方向的梯度能量须超过主方向的 0.5%
    else:
        # 窄图或大量破损时完整邻域不足，保留原来的小邻域判定。
        valid = cv2.erode(inside, np.ones((3, 3), np.uint8), borderValue=0) > 0
        coarse = gray
        min_ratio = 1e-4
    dx = cv2.Sobel(coarse, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(coarse, cv2.CV_32F, 0, 1)
    gradients = np.stack((dx[valid], dy[valid])).astype(float)
    (low, high), axes = np.linalg.eigh(gradients @ gradients.T)
    if high == 0:
        return 0, None
    # 即使已看出两个方向，条纹占主导时，单看原图也容易把条宽当作整个花回。
    basis = None
    if smooth and 0 < low < high / 8:
        basis = _stripe_basis(gray, valid, axes[:, 0], min_dist)
    return (2 if low > min_ratio * high else 1), basis


def _weak_axis(lat, acf, frac) -> bool:
    """某方向的近邻几乎不相关时，不让另一方向的多个高峰单独决定结果。"""
    for v in (lat.a, lat.b):
        x, y = np.rint(_center(acf) + v).astype(int)
        if 0 < y < acf.shape[0] - 1 and 0 < x < acf.shape[1] - 1:
            if (
                frac[y, x] >= MIN_OVERLAP
                and acf[y - 1 : y + 2, x - 1 : x + 2].max() < 0.25 * lat.score
            ):
                return True
    return False


def _recover(half, mask, min_dist) -> list[Lattice]:
    """常规搜索没有可靠默认项时，复查两向重复。搜索和交叉验证须在同一信号上通过。"""
    if mask.sum() < 64:
        return []
    for z in _signals(half, mask):
        acf, frac = autocorr(z, mask, DIAGONAL_OVERLAP)
        peaks = find_peaks(np.where(frac >= MIN_OVERLAP, acf, 0), min_dist, limit=12)
        pool = []
        for a, b in _bases(peaks, min_dist):
            if np.hypot(*a) < min_dist:
                continue
            score = _verified_score(acf, frac, a, b)
            if score >= MIN_SCORE:
                pool.append(Lattice(a, b, score))
        if not pool:
            continue
        pool.sort(key=lambda lat: -lat.score)
        seeds = pool[:POOL] + [pick_best(pool)]
        best = pick_explained(rank_by_explain(seeds, z, mask, np.ones(2)))
        if best is not None:
            others = rank_by_explain(
                variants(best, acf, frac, min_dist), z, mask, np.ones(2)
            )
            return [best] + others[:2]
    return []


def _contrast_primitive(small, old, shape, half_shape, min_dist):
    """污渍削弱了半对角的峰，常规胞倾斜又切不出时，用局部反差复查带心原胞。"""
    # 在搜索图上先消除缓变的亮度和反差，再沿用双轴、对角和留出块验证。
    detail = small.astype(np.float32)
    detail -= cv2.GaussianBlur(detail, (0, 0), 4)
    rms = np.sqrt(cv2.GaussianBlur(detail * detail, (0, 0), 4))
    # 分母最小取一个灰度级，避免平坦区域除零。以中灰为中心，保留约三个标准差。
    local = np.clip(128 + 40 * detail / np.maximum(rms, 1), 0, 255).astype(np.uint8)
    half = np.rint(
        cv2.resize(
            local.astype(np.float32), half_shape[::-1], interpolation=cv2.INTER_AREA
        )
    ).astype(np.uint8)
    found = _recover(half, np.ones(half.shape, bool), min_dist / 2)
    if not found:
        return None
    best = found[0]
    scale = np.array([shape[1] / half.shape[1], shape[0] / half.shape[0]])
    lat = Lattice(best.a * scale, best.b * scale, best.score, best.explain)
    if not lat.fits_work(shape):
        return None
    # 两条旧的独立位移必须分别落在新晶格的两条对角线上，允许方向互换和反向。
    diagonals = np.array([lat.a + lat.b, lat.a - lat.b])
    source = np.array([old.a, old.b])
    error = np.minimum(
        np.linalg.norm(source[:, None] - diagonals, axis=2),
        np.linalg.norm(source[:, None] + diagonals, axis=2),
    )
    agree = error <= 0.05 * np.linalg.norm(source, axis=1)[:, None]
    if (agree[0, 0] and agree[1, 1]) or (agree[0, 1] and agree[1, 0]):
        return lat
    return None


def _centered_primitive(direct, acf, frac, min_dist):
    """带心格的两个最强峰可能只给出常规胞。两条半对角线都有证据才尝试原胞。"""
    a, b = reduce_basis((direct.a + direct.b) / 2, (direct.b - direct.a) / 2)
    if np.hypot(*a) < min_dist:
        return None
    score = _verified_score(acf, frac, a, b)
    return Lattice(a, b, score) if score >= MIN_SCORE else None


def _check_supercell(best, direct, half, mask, k, z):
    """远处的高峰可能拼出跨很多个花回的超胞。用最强峰直接构成的原胞复核。"""
    if direct.area > 0.6 * best.area:
        return best
    # 短周期的四个近邻方向须有强支持，且原解的两向量都应落在这个小晶格上。
    a, b = direct.a, direct.b
    large, small = np.array([best.a, best.b]), np.array([a, b])
    nearest = np.rint(large @ np.linalg.inv(small)) @ small
    if np.any(
        np.linalg.norm(large - nearest, axis=1) > 0.05 * np.linalg.norm(large, axis=1)
    ):
        return best
    detail = explain(z, mask, a * k, b * k)
    if detail is None or detail < MIN_EXPLAIN:
        return best
    # 布面轻微扭曲时，短周期跨多次平移后细节容易错位。再对比大轮廓的留出误差。
    coarse = prepare(half, mask, 2.0)
    winner = pick_explained(rank_by_explain([best, direct], coarse, mask, k))
    if winner is not None and winner.area < best.area:
        return Lattice(a, b, direct.score, detail)
    return best


def _overlap_score(z, v, parts=1):
    """只比较位移后同时可见的像素。窄条分段取最小相关，防止单个相似角点主导。"""
    x, y = np.rint(v).astype(int)
    h, w = z.shape
    if min(w - abs(x), h - abs(y)) < 8:
        return -1.0
    a = z[max(0, -y) : min(h, h - y), max(0, -x) : min(w, w - x)]
    b = z[max(0, y) : min(h, h + y), max(0, x) : min(w, w + x)]
    axis = int(np.argmax(a.shape))
    scores = []
    for u, t in zip(
        np.array_split(a, parts, axis), np.array_split(b, parts, axis), strict=True
    ):
        p, q = (u - u.mean()).ravel(), (t - t.mean()).ravel()
        scores.append(float((p @ q) / np.sqrt((p @ p) * (q @ q) + 1e-10)))
    return min(scores)


def _sparse_repeat(z, mask, peaks, scale):
    """斜排花回常只有三个常规节点可见。直接在重叠区复核两轴和两条对角。"""
    strong = [(v * scale, score) for v, score in peaks if score >= 0.45]
    minimum = min(z.shape) / 4
    for a, b in _bases(strong, minimum):
        if np.hypot(*a) < minimum:
            continue
        # 只给周期数够、各段都相似的候选补分，不让强轴或局部重合抬高平均分。
        scores = [_overlap_score(z, v, 3) for v in (a, b, a + b, a - b)]
        if min(scores) < 0.45:
            continue
        fit = explain(z, mask, a, b)
        if fit is not None and fit >= 0.5:
            return Lattice(a / scale, b / scale, float(np.mean(scores)), fit)
    return None


def _edge_repeat(z, mask, peaks, scale):
    """花回占满画幅时，两个方向的边条和两个对角都要能独立对齐。"""
    strong = [(v * scale, score) for v, score in peaks if score >= 0.45]
    for a, b in _bases(strong, min(z.shape) / 3):
        if max(np.hypot(*a), np.hypot(*b)) < min(z.shape) * 2 / 3:
            continue
        if abs(a @ b) > 0.1 * np.hypot(*a) * np.hypot(*b):
            continue
        score = min(_overlap_score(z, v, 3) for v in (a, b))
        if score < 0.45 or min(_overlap_score(z, v) for v in (a + b, a - b)) < 0.3:
            continue
        # 常规搜索要求 1.5 周期。仅在以上四处重叠独立验证后才接受较窄的余量。
        fit = explain(z, mask, a, b, min_periods=1 + DIAGONAL_OVERLAP)
        if fit is not None and fit >= 0.2:
            return Lattice(a / scale, b / scale, score, fit)
    return None


def _weave_repeat(gray, min_dist):
    """用局部梯度强度寻找明暗不明显的织纹。频谱只提议周期，仍需用空间位移验证。"""
    h, w = gray.shape
    dx = cv2.Sobel(gray, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(gray, cv2.CV_32F, 0, 1)
    energy = cv2.magnitude(dx, dy)
    detail = cv2.GaussianBlur(energy, (0, 0), 2.5) - cv2.GaussianBlur(energy, (0, 0), 7)
    detail /= np.sqrt(cv2.GaussianBlur(detail * detail, (0, 0), 10) + 0.05)
    spectrum = np.fft.fftshift(np.fft.fft2(detail))
    power = np.abs(spectrum).astype(np.float32)
    y, x = np.ogrid[:h, :w]
    radius = np.hypot((x - w // 2) / w, (y - h // 2) / h)
    # 只看一个半平面，排除照明渐变、单个大轮廓和像素级织物噪声。
    valid = (radius >= 5 / min(h, w)) & (radius < 1 / min_dist)
    peaks = (power == cv2.dilate(power, np.ones((5, 5), np.uint8))) & valid
    peaks &= (y > h // 2) | ((y == h // 2) & (x > w // 2))
    py, px = np.nonzero(peaks)
    if len(px) < 2:
        return None
    freqs = []
    for i in np.argsort(-power[py, px])[:2]:
        j, k = py[i], px[i]
        r = radius[j, k]
        background = power[np.abs(radius - r) < 0.2 * r]
        if power[j, k] <= 5 * np.median(background):
            return None
        freqs.append((_subpixel(power, k, j) - [w // 2, h // 2]) / [w, h])
    lengths = np.linalg.norm(freqs, axis=1)
    if min(lengths) < 0.8 * max(lengths) or abs(cross(*freqs)) < 0.5 * np.prod(lengths):
        return None
    a, b = reduce_basis(*np.linalg.inv(freqs).T)
    # 两个主峰及其线性组合必须在未选频的纹理图上已经有重复。
    # 平移一个周期还要明显好于平移半个周期，避免把平滑背景当成重复。
    if any(
        _overlap_score(detail, v) < max(0.1, _overlap_score(detail, v / 2) + 0.08)
        for v in (a, b)
    ):
        return None
    if min(_overlap_score(detail, v) for v in (a + b, a - b)) < 0.05:
        return None
    # 保留同尺度的全部方向，不能只用选出的两个峰重建再给自己打分。
    band = spectrum * (np.abs(radius / lengths.mean() - 1) < 0.25)
    z = np.fft.ifft2(np.fft.ifftshift(band)).real.astype(np.float32)
    mask = np.ones_like(gray, dtype=bool)
    acf, frac = autocorr(z, mask)
    score = lattice_score(acf, frac, a, b, span=1)
    fit = explain(z, mask, a, b)
    if score < MIN_SCORE or fit is None or fit < MIN_EXPLAIN:
        return None
    return Lattice(a, b, min(score, 1.0), fit)


def _second_direction(raw, p, min_dist) -> float:
    """单向重复时另一方向最强的自相关峰（与 p 夹角超过约 15 度），供提示说明证据有多弱。"""
    best = 0.0
    for q, value in find_peaks(raw, min_dist, limit=None):
        if abs(cross(p, q)) >= 0.25 * np.hypot(*p) * np.hypot(*q):
            best = max(best, float(value))
    return best


def _single_axis(peaks, raw, min_dist, fxy):
    info = {}
    # 同一个方向的基频和倍频只能支持单向重复。
    for p, value in sorted(peaks, key=lambda pair: np.hypot(*pair[0])):
        if value >= 0.5 and any(
            s >= 0.45
            and min(np.linalg.norm(q - 2 * p), np.linalg.norm(q + 2 * p))
            < 0.05 * np.hypot(*p)
            for q, s in peaks
        ):
            info["single_shift"] = (p / fxy).tolist()
            info["single_score"] = float(value)
            info["second_score"] = _second_direction(raw, p, min_dist)
            break
    return info


def _coarse_repeat(gray, weave):
    """只检验明显大于织纹的轮廓。低通后两轴和对角都须有分布在各处的重复。"""
    period = max(np.hypot(*weave.a), np.hypot(*weave.b))
    minimum = 2 * period
    if min(gray.shape) < MIN_PERIODS * minimum:
        return None
    mask = np.ones_like(gray, dtype=bool)
    z = prepare(gray, mask, min(8.0, period / 4))
    raw, frac = autocorr(z, mask, DIAGONAL_OVERLAP)
    peaks = find_peaks(np.where(frac >= MIN_OVERLAP, raw, 0), minimum, limit=10)
    pool = []
    for a, b in _bases(peaks, minimum):
        if np.hypot(*a) < minimum:
            continue
        score = _verified_score(raw, frac, a, b)
        if score < MIN_SCORE or any(
            _overlap_score(z, v, 3) < 0.15 for v in (a, b, a + b, a - b)
        ):
            continue
        pool.append(Lattice(a, b, min(1.0, score)))
    if not pool:
        return None
    winner = pick_explained(rank_by_explain(pool, z, mask, np.ones(2)))
    # 同一层上比较，避免把细纹的倍周期换个名称再交给用户。
    fine_fit = explain(z, mask, weave.a, weave.b)
    if winner is not None and winner.explain >= max(0.15, (fine_fit or 0) + 0.1):
        return winner
    return None


def _fragment(small, raw, min_dist, z, zmask, k, fxy):
    peaks = find_peaks(raw, min_dist, limit=8)
    info = {"peaks": len(peaks), "explain": None}
    lat = _edge_repeat(z, zmask, peaks, k)
    if lat is not None:
        info["evidence"] = "edges"
    else:
        lat = _weave_repeat(small, min_dist)
        if lat is not None:
            info["evidence"] = "texture"
    if lat is None:
        info.update(_single_axis(peaks, raw, min_dist, fxy))
        return [], info
    ranked = [lat]
    if info["evidence"] == "texture":
        main = _coarse_repeat(small, lat)
        if main is not None and main.fits_work(small.shape):
            ranked.insert(0, main)
            info["evidence"] = "multiscale"
    info["explain"] = ranked[0].explain
    return [Lattice(c.a / fxy, c.b / fxy, c.score, c.explain) for c in ranked], info


def search(gray: np.ndarray, mask: np.ndarray) -> tuple[list[Lattice], dict]:
    """返回前三候选（工作图像素）和调试信息。"""
    h, w = gray.shape
    f = min(1.0, SEARCH_LONG_SIDE / max(h, w))
    small, small_mask = _resize_masked(
        gray,
        (mask > 0).astype(np.float32),
        (max(1, round(w * f)), max(1, round(h * f))),
    )
    min_dist = max(8.0, 0.03 * min(small.shape))
    directions, stripe = _gradient_structure(small, small_mask, min_dist)
    if directions < 2 and stripe is None:
        return [], {"peaks": 0, "gradient_directions": directions}
    # 取整后两轴的实际缩放比例可能不同，换回全分辨率时按轴分别除
    fxy = np.array([small.shape[1] / w, small.shape[0] / h])
    raw, frac = autocorr(prepare(small, small_mask, 1.0), small_mask, DIAGONAL_OVERLAP)
    acf = np.where(frac >= MIN_OVERLAP, raw, 0)
    peaks = find_peaks(acf, min_dist)
    cands = candidates(acf, frac, min_dist, peaks=peaks)
    direct = _direct_candidate(peaks, raw, frac, min_dist)
    # 在排序之前排除无法切出的直取解，否则它会挤掉原候选，最后只剩自己的倍周期变体。
    if direct is not None and not direct.fits_work(gray.shape, fxy):
        direct = None
    # 候选池：自相关得分最高的几组、得分接近时面积最小的一组（干净的图上各种超胞得分
    # 几乎一样，最小原胞不一定排得进前几），以及它们的半周期、倍周期变体
    by_acf = sorted(cands, key=lambda c: -c.score)[:POOL]
    smallest = pick_best(cands)
    seeds = ([smallest] if smallest is not None else []) + by_acf[:3]
    pool = list(by_acf) + seeds[:1]
    if direct is not None:
        pool.append(direct)
        primitive = _centered_primitive(direct, raw, frac, min_dist)
        if primitive is not None and primitive.fits_work(gray.shape, fxy):
            pool.append(primitive)
    for c in seeds:
        pool += variants(c, acf, frac, min_dist)

    # 解释力在再缩一半的图上算，单元格约 2 像素见方
    half, half_mask = _resize_masked(
        small,
        small_mask,
        (max(1, small.shape[1] // 2), max(1, small.shape[0] // 2)),
    )
    z = prepare(half, half_mask, 0.5)
    # 边长为奇数时两轴比例不同（如 67 → 33），只按宽度算会把纵向周期数算少
    k = np.array([half.shape[1] / small.shape[1], half.shape[0] / small.shape[0]])
    zmask = half_mask > 0
    best = pick_explained(rank_by_explain(pool, z, zmask, k))
    if best is not None and direct is not None:
        best = _check_supercell(best, direct, half, zmask, k, z)
    if stripe is not None:
        # 细节的周期还须能解释原图，不能凭一层碰巧重复的噪声覆盖原解。
        a, b = stripe
        score = _verified_score(raw, frac, a, b)
        fit = explain(z, zmask, a * k, b * k)
        if score >= STRIPE_MIN_SCORE and fit is not None and fit >= 0.5:
            best = Lattice(a, b, score, fit)
        elif directions == 1:
            return [], {"peaks": 0, "gradient_directions": directions}
    full = min(small.shape) >= 96 and (small_mask == 1).all()
    weak = best is None or best.explain < 0.5
    strong_peak = peaks and peaks[0][1] >= 0.5
    # 倍频和斜排的对角可能只在较窄的重叠区可见。
    broad = find_peaks(raw, min_dist, limit=8) if full and (weak or strong_peak) else []
    if broad and weak:
        sparse = _sparse_repeat(z, zmask, broad, k)
        if sparse is not None and (best is None or sparse.explain > best.explain + 0.1):
            best = sparse
    if best is not None and best.score >= MIN_SCORE:
        if broad and strong_peak:
            # 强轴及其倍频会抬高节点平均分和留出分。只在有倍频且次峰很弱时判为单向。
            single = _single_axis(broad, raw, min_dist, fxy)
            if single and single["second_score"] < 0.25 * single["single_score"]:
                return [], {"peaks": len(peaks), "explain": None, **single}
        if _weak_axis(best, acf, frac):
            return [], {"peaks": len(cands), "explain": None}
    ranked = []
    if best is None or best.score < MIN_SCORE:
        recovered = _recover(half, zmask, min_dist / 2)
        ranked = [Lattice(c.a / k, c.b / k, c.score, c.explain) for c in recovered]
    from_recovery = bool(ranked)
    if not ranked:
        if best is None:
            if full:
                return _fragment(small, raw, min_dist, z, zmask, k, fxy)
            return [], {"peaks": len(cands), "explain": None}
        others = rank_by_explain(variants(best, acf, frac, min_dist), z, zmask, k)
        ranked = [best] + others[:2]

    acf_full, frac_full = autocorr(prepare(gray, mask, 1.5), mask)
    out = []
    for lat in ranked:
        a = refine(acf_full, frac_full, lat.a / fxy, 2.5 / f)
        b = refine(acf_full, frac_full, lat.b / fxy, 2.5 / f)
        if abs(cross(a, b)) < 0.8 * lat.area / (fxy[0] * fxy[1]):
            a, b = lat.a / fxy, lat.b / fxy
        a, b = reduce_basis(a, b)
        if min(np.hypot(*a), np.hypot(*b)) < 8:
            continue
        out.append(Lattice(a, b, float(np.clip(lat.score, 0, 1)), lat.explain))
    info = {"peaks": len(cands), "search_scale": f, "explain": ranked[0].explain}
    # 只复查本来没有可交付默认项的完整图。已有可切的候选或人工掩膜都不动。
    if (
        full
        and from_recovery
        and out
        and out[0].score >= MIN_SCORE
        and out[0].explain is not None
        and out[0].explain >= MIN_EXPLAIN
        and not out[0].fits_work(gray.shape, allow_approx=True)
        and not any(
            lat.score >= MIN_SCORE
            and lat.explain is not None
            and lat.explain >= MIN_EXPLAIN
            and lat.fits_work(gray.shape, allow_approx=True)
            for lat in out[1:]
        )
    ):
        primitive = _contrast_primitive(small, out[0], gray.shape, half.shape, min_dist)
        if primitive is not None:
            return [primitive], {
                **info,
                "explain": primitive.explain,
                "evidence": "contrast",
            }
    return out, info
