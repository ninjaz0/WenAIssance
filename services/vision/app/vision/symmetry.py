"""对称判别（PLAN 8.1 第 7、8 步）。

四方连续：在叠出的循环单元上，对每个与晶格相容的候选操作（2、3、4、6 次旋转，
各方向的反射）求周期互相关的最佳平移和得分。得分过线的反射再按平移分量分成镜像和滑移，
最后按标准判别流程得出 17 个壁纸群之一，并给出旋转中心和镜像、滑移轴的位置。

团花：以前景质心为极点做极坐标展开，沿角度方向自相关得旋转次数 n，再检验镜像，得 Cn 或 Dn。

所有坐标先在循环单元（或工作图）里算，最后由调用方换到工作图像素。
"""

from dataclasses import dataclass, field

import cv2
import numpy as np

THRESHOLD = 0.65  # 操作得分的最低门槛
BELOW_CONSISTENCY = 0.1  # 真对称的得分应接近重复块之间的一致性，最多低这么多
AMBIGUOUS = 0.03  # 有操作得分离阈值太近时，群名留空
ROSETTE_THRESHOLD = 0.6  # 团花旋转和镜像的门槛
WORK_SIDE = 128  # 判别时循环单元缩到的长边
ROT = {2: 180.0, 3: 120.0, 4: 90.0, 6: 60.0}
AXES = (0.0, 30.0, 45.0, 60.0, 90.0, 120.0, 135.0, 150.0)


def rotation(deg: float) -> np.ndarray:
    t = np.radians(deg)
    return np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])


def reflection(deg: float) -> np.ndarray:
    """沿方向 deg（图像坐标，y 向下）的直线做反射。"""
    t = np.radians(2 * deg)
    return np.array([[np.cos(t), np.sin(t)], [np.sin(t), -np.cos(t)]])


def lattice_basis(width: float, height: float, kind: str) -> np.ndarray:
    """循环单元（矩形超单元）里的原胞基，按列放。带心和六角格的原胞是半个超单元。"""
    if kind in ("centered", "hex"):
        return np.array([[width, width / 2], [0.0, height / 2]])
    return np.array([[width, 0.0], [0.0, height]])


def compatible(linear: np.ndarray, basis: np.ndarray, tol: float = 0.06) -> bool:
    """操作把晶格映到自己：在原胞基下的矩阵接近整数。"""
    c = np.linalg.solve(basis, linear @ basis)
    return bool(np.all(np.abs(c - np.round(c)) < tol))


def lattice_points(basis: np.ndarray, reach: int = 3) -> np.ndarray:
    r = range(-reach, reach + 1)
    return np.array([basis @ np.array([i, j]) for i in r for j in r])


def _standardize(img: np.ndarray) -> np.ndarray:
    z = img.astype(np.float64)
    z -= z.mean(axis=(0, 1), keepdims=True)
    s = z.std()
    return z / s if s > 1e-9 else z


def best_shift(p: np.ndarray, q: np.ndarray) -> tuple[float, np.ndarray]:
    """周期边界下 p(x) ≈ q(x − t) 的最佳平移 t（亚像素）和归一化互相关得分。

    p、q 已经零均值、单位方差，可以带颜色通道。"""
    fp = np.fft.fft2(p, axes=(0, 1))
    fq = np.fft.fft2(q, axes=(0, 1))
    prod = fp * np.conj(fq)
    if prod.ndim == 3:
        prod = prod.sum(axis=2)
    corr = np.real(np.fft.ifft2(prod)) / p.size
    h, w = corr.shape
    y, x = np.unravel_index(int(np.argmax(corr)), corr.shape)

    def sub(m1, c, p1):
        d = m1 - 2 * c + p1
        return 0.0 if abs(d) < 1e-12 else float(np.clip(0.5 * (m1 - p1) / d, -0.5, 0.5))

    c = corr[y, x]
    dx = sub(corr[y, (x - 1) % w], c, corr[y, (x + 1) % w])
    dy = sub(corr[(y - 1) % h, x], c, corr[(y + 1) % h, x])
    t = np.array([x + dx, y + dy])
    t = np.where(t > np.array([w, h]) / 2, t - np.array([w, h]), t)
    return float(c), t


def _warp(
    p: np.ndarray,
    linear: np.ndarray,
    origin: np.ndarray,
    shift: np.ndarray | None = None,
) -> np.ndarray:
    """绕 origin 变换后平移 shift，周期边界。合成一次仿射，避免重复插值。"""
    offset = origin - linear @ origin
    if shift is not None:
        offset += shift
    m = np.column_stack((linear, offset)).astype(np.float64)
    h, w = p.shape[:2]
    return cv2.warpAffine(
        p.astype(np.float32),
        m,
        (w, h),
        flags=cv2.INTER_LINEAR if shift is None else cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_WRAP,
    ).astype(np.float64)


@dataclass
class Found:
    """一个候选操作族的检验结果。坐标都在循环单元原尺寸下。"""

    kind: str  # rot / ref
    order: int = 0  # 旋转次数
    axis: float = 0.0  # 反射轴方向，度
    score: float = 0.0
    shift: np.ndarray = field(default_factory=lambda: np.zeros(2))
    mirror: bool = False  # 反射族里有纯镜像
    glide: bool = False  # 反射族里有纯滑移（没有镜像时才有意义）


def _probe(z, scale, basis, origin) -> list[Found]:
    """在缩小后的单元 z 上检验所有相容的操作。scale = diag(sx, sy) 把原尺寸换成缩小后的像素。"""
    s, s_inv = np.diag(scale), np.diag(1 / scale)
    o_small = s @ origin
    out = []
    cands = [("rot", n, 0.0, rotation(deg)) for n, deg in ROT.items()]
    cands += [("ref", 0, deg, reflection(deg)) for deg in AXES]
    for kind, n, deg, lin in cands:
        if not compatible(lin, basis):
            continue
        g = s @ lin @ s_inv
        q = _warp(z, g, o_small)
        score, t_small = best_shift(z, q)
        # FFT 只给出整数峰值。把亚像素平移合进原变换，再按对齐后的方差归一化。
        # 复核用双三次插值，减轻双线性平滑让不同细节看起来相似的问题。
        aligned = _standardize(_warp(z, g, o_small, t_small))
        score = min(1.0, max(score, float(np.mean(z * aligned))))
        f = Found(kind, n, deg, score, s_inv @ t_small)
        if kind == "ref":
            f.mirror, f.glide = _mirror_or_glide(f, basis)
        out.append(f)
    return out


def _axis_frame(deg: float) -> tuple[np.ndarray, np.ndarray]:
    t = np.radians(deg)
    return np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)])


def _period_along(u: np.ndarray, basis: np.ndarray) -> tuple[float, float]:
    """(q, p)：格点在 u 上投影的最小正值，和平行于 u 的最短格向量长度。"""
    pts = lattice_points(basis, 4)
    # 循环单元的像素尺寸取过整，六角格不严格；投影小于最短格向量的 2% 算 0
    eps = 0.02 * float(np.linalg.norm(basis, axis=0).min())
    proj = np.abs(pts @ u)
    q = float(proj[proj > eps].min())
    perp = np.abs(pts @ np.array([-u[1], u[0]]))
    par = proj[(perp < eps) & (proj > eps)]
    return q, float(par.min()) if par.size else np.inf


def _mirror_or_glide(
    f: Found, basis: np.ndarray, tol: float = 0.18
) -> tuple[bool, bool]:
    u, _ = _axis_frame(f.axis)
    q, _ = _period_along(u, basis)
    frac = (float(f.shift @ u) / q) % 1.0
    mirror = min(frac, 1 - frac) < tol
    glide = not mirror and abs(frac - 0.5) < tol
    return mirror, glide


def centered_along(deg: float, basis: np.ndarray) -> bool:
    """沿这个方向看晶格是不是带心的（cm、cmm 与 pm、pmm 的区别）。"""
    u, _ = _axis_frame(deg)
    q, p = _period_along(u, basis)
    return np.isfinite(p) and abs(p / q - 2) < 0.1


def classify(
    found: list[Found], basis: np.ndarray, threshold: float = THRESHOLD
) -> tuple[str, int, list[Found]]:
    """按通过检验的操作定群。返回群名、旋转次数和通过的操作。"""
    ok = [f for f in found if f.score >= threshold]
    rots = {f.order for f in ok if f.kind == "rot"}
    n = (
        6
        if 6 in rots or {2, 3} <= rots
        else 4
        if 4 in rots
        else 3
        if 3 in rots
        else 2
        if 2 in rots
        else 1
    )
    refs = [f for f in ok if f.kind == "ref" and (f.mirror or f.glide)]
    mirrors = [f for f in refs if f.mirror]
    shortest = min(
        lattice_points(basis, 2)[np.any(lattice_points(basis, 2) != 0, axis=1)],
        key=np.linalg.norm,
    )
    short_deg = np.degrees(np.arctan2(shortest[1], shortest[0])) % 180

    def along(f: Found, deg: float) -> bool:
        d = abs((f.axis - deg) % 180)
        return min(d, 180 - d) < 5

    if n == 1:
        if mirrors:
            group = "cm" if centered_along(mirrors[0].axis, basis) else "pm"
        elif refs:
            group = "pg"
        else:
            group = "p1"
    elif n == 2:
        dirs = {round(f.axis) % 180 for f in mirrors}
        perpendicular = any((d + 90) % 180 in dirs for d in dirs)
        if perpendicular:
            group = "cmm" if any(centered_along(d, basis) for d in dirs) else "pmm"
        elif mirrors:
            group = "pmg"
        elif refs:
            group = "pgg"
        else:
            group = "p2"
    elif n == 4:
        if any(along(f, short_deg) or along(f, short_deg + 90) for f in mirrors):
            group = "p4m"
        elif refs:
            group = "p4g"
        else:
            group = "p4"
    elif n == 3:
        if not mirrors:
            group = "p3"
        elif any(
            along(f, short_deg) or along(f, short_deg + 60) or along(f, short_deg + 120)
            for f in mirrors
        ):
            group = "p31m"
        else:
            group = "p3m1"
    else:
        group = "p6m" if mirrors else "p6"
    return group, n, ok


def _confidence(found: list[Found], threshold: float) -> tuple[float, bool]:
    """离阈值最近的那个操作决定把握。太近就认为判别不出来。"""
    if not found:
        return 0.0, True
    margin = min(abs(f.score - threshold) for f in found)
    return round(float(np.clip(0.5 + margin / 0.6, 0, 1)), 3), margin < AMBIGUOUS


def _wrap(p: np.ndarray, size: np.ndarray) -> np.ndarray:
    return np.mod(p, size)


def _dedupe(points: list[np.ndarray], size: np.ndarray, eps: float) -> list[np.ndarray]:
    out: list[np.ndarray] = []
    for p in points:
        if not any(
            np.all(np.abs((p - q + size / 2) % size - size / 2) < eps) for q in out
        ):
            out.append(p)
    return out


def _centers(f: Found, basis, origin, size) -> list[np.ndarray]:
    """一个旋转族在循环单元里的全部中心：c = o + (I − R)⁻¹(t + L)。"""
    lin = rotation(ROT[f.order])
    inv = np.linalg.inv(np.eye(2) - lin)
    pts = [_wrap(origin + inv @ (f.shift + L), size) for L in lattice_points(basis, 3)]
    return _dedupe(pts, size, 0.02 * size.min())


def _axes(f: Found, basis, origin, size) -> list[tuple[np.ndarray, str]]:
    """一个反射族在循环单元里穿过的全部轴：每个 t + L 给一条轴，纯镜像优先。"""
    u, nrm = _axis_frame(f.axis)
    q, par = _period_along(u, basis)
    # 同一条轴上的操作相差平行于轴的格向量，所以按平行周期判镜像还是滑移。
    # 带心方向上平行周期是最小投影的两倍，用最小投影会把滑移线当成镜像线。
    period = par if np.isfinite(par) else q
    corners = np.array([[0, 0], [size[0], 0], [0, size[1]], size]) - origin
    lo, hi = (corners @ nrm).min(), (corners @ nrm).max()
    lines: dict[float, str] = {}
    for L in lattice_points(basis, 4):
        tau = f.shift + L
        d = float(tau @ nrm) / 2
        if not lo - 1e-6 <= d <= hi + 1e-6:
            continue
        frac = (float(tau @ u) / period) % 1.0
        kind = (
            "mirror"
            if min(frac, 1 - frac) < 0.18
            else "glide"
            if abs(frac - 0.5) < 0.18
            else None
        )
        if kind is None:
            continue
        key = round(d, 1)
        hit = next((k for k in lines if abs(k - key) < 0.02 * size.min()), None)
        if hit is None:
            lines[key] = kind
        elif kind == "mirror":
            lines[hit] = "mirror"
    return [(origin + d * nrm, kind) for d, kind in sorted(lines.items())]


@dataclass
class WallpaperResult:
    group: str | None
    order: int
    confidence: float
    ops: list[dict]  # 循环单元坐标


def half_shift_score(z: np.ndarray) -> float:
    """循环单元平移半个超单元 (W/2, H/2) 后与自己的相关。带心晶格应接近 1。"""
    h, w = z.shape[:2]
    m = np.float64([[1, 0, w / 2], [0, 1, h / 2]])
    moved = cv2.warpAffine(
        z.astype(np.float32),
        m,
        (w, h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_WRAP,
    )
    return float((z * moved).sum() / z.size)


def wallpaper(
    cell: np.ndarray, kind: str, consistency: float | None = None
) -> WallpaperResult:
    """在循环单元（矩形超单元，BGR 或灰度）上判别壁纸群。斜格只检验 2 次旋转。

    consistency 是重复块与循环单元的相关系数（见 cell.consistency），用来定阈值：
    真对称操作的得分应当和平移一样好。"""
    h, w = cell.shape[:2]
    k = min(1.0, WORK_SIDE / max(h, w))
    sw, sh = max(8, round(w * k)), max(8, round(h * k))
    small = cv2.resize(cell, (sw, sh), interpolation=cv2.INTER_AREA)
    z = _standardize(small)
    scale = np.array([sw / w, sh / h])
    origin = np.array([w / 2, h / 2])
    threshold = THRESHOLD
    if consistency is not None:
        threshold = max(THRESHOLD, consistency - BELOW_CONSISTENCY)
    # 滑移副本有时让晶格搜索误认成带心平移；带心平移本身对不上就按矩形格算
    if kind in ("centered", "hex") and half_shift_score(z) < threshold:
        kind = "rect"
    basis = lattice_basis(float(w), float(h), kind)
    found = _probe(z, scale, basis, origin)
    if kind == "oblique":
        found = [f for f in found if f.kind == "rot" and f.order == 2]
    group, order, ok = classify(found, basis, threshold)
    confidence, unsure = _confidence(found, threshold)

    size = np.array([float(w), float(h)])
    ops: list[dict] = []
    taken: list[np.ndarray] = []
    for f in sorted((f for f in ok if f.kind == "rot"), key=lambda f: -f.order):
        for c in _centers(f, basis, origin, size):
            if any(np.allclose(c, t, atol=0.02 * size.min()) for t in taken):
                continue  # 高次旋转中心上不再标低次
            taken.append(c)
            ops.append({"type": f"rot{f.order}", "score": f.score, "center": c})
    for f in ok:
        if f.kind != "ref" or not (f.mirror or f.glide):
            continue
        u, _ = _axis_frame(f.axis)
        for point, kind_ in _axes(f, basis, origin, size):
            ops.append(
                {"type": kind_, "score": f.score, "axis": {"point": point, "dir": u}}
            )
    return WallpaperResult(None if unsure else group, order, confidence, ops)


@dataclass
class RosetteResult:
    group: str
    order: int
    score: float  # n 次旋转的得分
    confidence: float
    center: np.ndarray
    ops: list[dict]  # 工作图坐标


ANGLES = 840  # 2 到 8 的公倍数，旋转 360/n 正好是整数格


def rosette(img: np.ndarray, max_order: int = 12) -> RosetteResult | None:
    """单独纹样或团花：返回旋转次数和镜像。没有 2 次以上旋转时返回 None。"""
    h, w = img.shape[:2]
    k = min(1.0, 400 / max(h, w))
    small = cv2.resize(
        img, (max(8, round(w * k)), max(8, round(h * k))), interpolation=cv2.INTER_AREA
    )
    f = small.astype(np.float64)
    if f.ndim == 2:
        f = f[..., None]
    border = np.concatenate([f[0], f[-1], f[:, 0], f[:, -1]])
    bg = np.median(border, axis=0)
    weight = np.abs(f - bg).sum(axis=2)
    weight[weight < 0.1 * weight.max()] = 0
    total = weight.sum()
    if total <= 0:
        return None
    ys, xs = np.mgrid[0 : weight.shape[0], 0 : weight.shape[1]]
    c = np.array([(xs * weight).sum(), (ys * weight).sum()]) / total
    radius = float(
        min(c[0], c[1], weight.shape[1] - 1 - c[0], weight.shape[0] - 1 - c[1])
    )
    if radius < 12:
        return None
    rings = max(16, int(radius))
    polar = cv2.warpPolar(
        (f - bg).astype(np.float32),
        (rings, ANGLES),
        tuple(c),
        radius,
        cv2.WARP_POLAR_LINEAR,
    )
    if polar.ndim == 2:
        polar = polar[..., None]
    z = polar.astype(np.float64)
    # 每一圈减去自己的均值，只留随角度变化的部分；否则径向轮廓让任何转角都得高分
    z -= z.mean(axis=0, keepdims=True)
    norm = (z * z).sum()
    if norm <= 1e-9:
        return None

    def rot_score(n: int) -> float:
        return float((z * np.roll(z, round(ANGLES / n), axis=0)).sum() / norm)

    scores = {n: rot_score(n) for n in range(2, max_order + 1)}
    best = max(scores.values())
    if best < ROSETTE_THRESHOLD:
        return None
    # n 次对称时 n 的因数也都对称，得分相当；取与最高分相当的最大 n。
    # 母题宽时相近的错误 n（7 和 8）也能过门槛，但得分明显低，不能只看过线。
    n = max(k for k, v in scores.items() if v >= max(ROSETTE_THRESHOLD, best - 0.05))
    # 镜像：θ → −θ 后沿角度方向做周期互相关
    flipped = np.roll(z[::-1], 1, axis=0)
    fz = np.fft.fft(z, axis=0)
    ff = np.fft.fft(flipped, axis=0)
    corr = np.real(np.fft.ifft(fz * np.conj(ff), axis=0)).sum(axis=(1, 2)) / norm
    s = int(np.argmax(corr))
    mirror_score = float(corr[s])
    # 镜像可以自由选轴，碰巧对上的机会多；要求和旋转得分相当，真图上两者一起变差
    mirror_threshold = max(ROSETTE_THRESHOLD, scores[n] - 0.1)
    dihedral = mirror_score >= mirror_threshold

    center = c / k
    ops: list[dict] = [
        {"type": f"rot{d}", "score": scores[d], "center": center}
        for d in (6, 4, 3, 2)
        if n % d == 0 and d in scores
    ][:1]
    if dihedral:
        base = s * 180.0 / ANGLES  # 轴角 = 平移的一半
        for i in range(n):
            t = np.radians(base + i * 180.0 / n)
            ops.append(
                {
                    "type": "mirror",
                    "score": mirror_score,
                    "axis": {"point": center, "dir": np.array([np.cos(t), np.sin(t)])},
                }
            )
    margin = min(scores[n] - ROSETTE_THRESHOLD, abs(mirror_score - mirror_threshold))
    confidence = round(float(np.clip(0.5 + margin / 0.6, 0, 1)), 3)
    return RosetteResult(
        f"{'D' if dihedral else 'C'}{n}", n, scores[n], confidence, center, ops
    )
