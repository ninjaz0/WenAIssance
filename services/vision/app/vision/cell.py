"""归一到矩形花回，并叠出循环单元和证据图（PLAN 8.1 第 6 步和"归一到矩形花回"）。"""

import math
from dataclasses import dataclass

import cv2
import numpy as np

from .geom import cross


@dataclass
class RectCell:
    angle_deg: float  # 把图旋转这个角度后，a 水平
    u: np.ndarray  # 旋转后的矩形花回横向量 (W, 0)
    v: np.ndarray  # 旋转后的纵向量 (偏移, H)，偏移接近 0
    kind: str  # rect / centered / hex / oblique
    exact: bool  # False 表示斜格，只能近似


def axis_basis(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """换一组同一晶格的基：a 取最接近水平的短格向量（织物照片多半是横平竖直的），
    b 取与 a 构成原胞的最短向量。

    先确定短向量范围，再排除 2a、3a 等配不出原胞的倍数向量。
    若先排除倍数，长宽比大时会把更长的斜向量挤进短向量范围。"""
    area = abs(cross(a, b))
    candidates = []
    for i in range(-3, 4):
        for j in range(-3, 4):
            v = i * a + j * b
            if v[0] > 1e-9 or (abs(v[0]) <= 1e-9 and v[1] > 0):
                candidates.append((v, math.gcd(i, j) == 1))
    candidates.sort(key=lambda pair: np.hypot(*pair[0]))
    vecs = [v for v, primitive in candidates if primitive]

    def tilt(v):
        return abs(v[1]) / np.hypot(*v)

    near = [v for v in vecs if tilt(v) < np.sin(np.radians(10))]
    if near:
        na = min(near, key=lambda v: np.hypot(*v))
    else:
        short = [v for v, primitive in candidates[:6] if primitive]
        if not short:
            raise ValueError("切不出原胞")
        na = min(short, key=lambda v: (round(tilt(v), 9), np.hypot(*v)))
    prim = [v for v in vecs if abs(abs(cross(na, v)) - area) < 0.02 * area]
    if not prim:
        raise ValueError("切不出原胞")
    nb = min(prim, key=lambda v: np.hypot(*v))
    return na, nb


def normalize(
    a: np.ndarray, b: np.ndarray, shape: tuple[int, int] | None = None
) -> RectCell:
    """选更接近水平的基向量作 a，旋转到水平，再找 4 倍以内的矩形超单元。

    传入工作图 shape 后，若精确超单元高于旋转后的画布，就从能容纳的倍数中
    选取整像素残差最小的斜格近似。残差相同时优先较短的周期。
    """
    a, b = axis_basis(a, b)
    if a[0] < 0:
        a = -a
    theta = float(np.arctan2(a[1], a[0]))
    rot = np.array(
        [[np.cos(-theta), -np.sin(-theta)], [np.sin(-theta), np.cos(-theta)]]
    )
    ra, rb = rot @ a, rot @ b
    if rb[1] < 0:
        rb = -rb
    w = float(ra[0])
    tol = max(1.5, 0.02 * w)
    tried = []
    for k in range(1, 5):
        resid = k * rb[0] - round(k * rb[0] / w) * w
        tried.append((k, resid))
        if abs(resid) <= tol:
            break
    k, resid = min(tried, key=lambda t: abs(t[1]))
    if shape is not None and abs(resid) <= tol and k > 1:
        limit = rotated_shape(shape, np.degrees(theta))[0]
        if k * rb[1] > limit:
            # 1/3 行错位时，一倍和两倍的残差等大反向。忽略亚像素差，
            # 避免序列化晶格坐标前后因浮点微差而切出不同高度。
            fit = [t for t in tried if 8 <= t[0] * rb[1] <= limit]
            if fit:
                k, resid = min(fit, key=lambda t: round(abs(t[1])))
    exact = abs(resid) <= tol
    v = np.array([resid, k * rb[1]])
    if not exact:
        kind = "oblique"
    elif k == 1:
        kind = "rect"
    elif (
        k == 2
        and abs(np.hypot(*rb) / w - 1) < 0.04
        and abs(abs(rb[0]) / w - 0.5) < 0.04
    ):
        kind = "hex"
    elif k == 2:
        kind = "centered"
    else:
        kind = "oblique"
    return RectCell(np.degrees(theta), np.array([w, 0.0]), v, kind, exact)


def rotation_affine(
    shape: tuple[int, int], angle_deg: float
) -> tuple[np.ndarray, tuple[int, int]]:
    """`rotate` 用的 2×3 仿射矩阵（工作图 → 旋转后的图）和旋转后的 (宽, 高)。"""
    h, w = shape[:2]
    if abs(angle_deg) < 0.3:
        return np.array([[1.0, 0, 0], [0, 1.0, 0]]), (w, h)
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle_deg, 1.0)
    cos, sin = abs(m[0, 0]), abs(m[0, 1])
    nw, nh = int(h * sin + w * cos), int(h * cos + w * sin)
    m[0, 2] += nw / 2 - w / 2
    m[1, 2] += nh / 2 - h / 2
    return m, (nw, nh)


def rotate(
    img: np.ndarray, mask: np.ndarray, angle_deg: float
) -> tuple[np.ndarray, np.ndarray]:
    """绕中心旋转 -angle，画布扩大，掩膜外为 0。角度很小时不旋转。

    有遮挡时，只有双线性插值的四个邻点全部有效的像素才算有效，
    这样破损区的颜色不会混进仍标为有效的像素。"""
    if abs(angle_deg) < 0.3:
        return img, mask
    m, (nw, nh) = rotation_affine(mask.shape, angle_deg)
    out = cv2.warpAffine(img, m, (nw, nh), flags=cv2.INTER_LINEAR, borderValue=0)
    if mask.all():
        om = cv2.warpAffine(mask, m, (nw, nh), flags=cv2.INTER_NEAREST, borderValue=0)
        return out, om
    cover = cv2.warpAffine(
        (mask > 0).astype(np.float32),
        m,
        (nw, nh),
        flags=cv2.INTER_LINEAR,
        borderValue=0,
    )
    om = np.where(cover >= 1 - 1e-4, mask.max(), 0).astype(mask.dtype)
    return out, om


def cell_shear(rc: RectCell) -> float:
    """精确花回的行错位 v[0] 摊到每一行上的水平剪切量。

    下一行花回相对本行错开 v[0]。按剪切采样后，单元的底边正好接上下一行的顶边，
    纹谱按矩形平铺时上下接缝不再错开 v[0]。斜格只是位图近似（剪切会很大），不做。
    """
    if not rc.exact:
        return 0.0
    return float(rc.v[0]) / float(rc.v[1])


def _extract(img, mask, x0, y0, size, shear: float = 0.0, *, fragments=False):
    """取一块：单元像素 (u, v) 对应图上 (x0 + u + round(shear·v), y0 + v)。

    剪切按整像素逐行错开，不额外插值，避免把单元抹模糊。
    """
    if shear:
        w, h = size
        u, v = np.meshgrid(
            np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32)
        )
        mx = u + np.round(shear * v) + np.float32(x0)
        my = v + np.float32(y0)
        blk = cv2.remap(img, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        m = cv2.remap(mask, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        return blk, m == 1 if fragments else m > 0.99
    t = np.float32([[1, 0, -x0], [0, 1, -y0]])
    blk = cv2.warpAffine(
        img, t, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT
    )
    m = cv2.warpAffine(
        mask, t, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT
    )
    # 复原时连双线性插值中权重仅 1/1024 的遮挡点也排除。
    return blk, m == 1 if fragments else m > 0.99


def _median(stack: np.ndarray, valid: np.ndarray) -> np.ndarray:
    data = np.where(valid[..., None], stack, np.nan)
    with np.errstate(all="ignore"):
        import warnings

        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            med = np.nanmedian(data, axis=0)
    return med


def rotated_shape(shape: tuple[int, int], angle_deg: float) -> tuple[int, int]:
    """`rotate` 之后画布的 (高, 宽)。"""
    h, w = shape[:2]
    if abs(angle_deg) < 0.3:
        return h, w
    t = np.radians(angle_deg)
    cos, sin = abs(np.cos(t)), abs(np.sin(t))
    return int(w * sin + h * cos), int(h * sin + w * cos)


def fits(shape: tuple[int, int], rc: RectCell) -> bool:
    """矩形花回能不能在旋转后的工作图里切出来。"""
    h, w = rotated_shape(shape, rc.angle_deg)
    cw, ch = float(rc.u[0]), float(rc.v[1])
    return 8 <= cw <= w and 8 <= ch <= h


def _keep_interior(accepted, valid, origins, shape, shear):
    """少量重复时，两个观测可能因偏离均值一样远而被同时剔除。

    仅在有观测却全被剔除的位置，取距图边较远的一份，降低布边和画框干扰。
    被掩膜遮挡或画面外本来就没有观测的位置仍为零证据。
    """
    y, x = np.nonzero(valid.any(axis=0) & ~accepted.any(axis=0))
    if not x.size:
        return
    h, w = shape
    distances = []
    for n, (x0, y0) in enumerate(origins):
        u, v = x + x0 + np.round(y * shear), y + y0
        distance = np.minimum(np.minimum(u, w - 1 - u), np.minimum(v, h - 1 - v))
        distances.append(np.where(valid[n, y, x], distance, -np.inf))
    accepted[np.argmax(distances, axis=0), y, x] = True


def stack_cell(
    img: np.ndarray, mask: np.ndarray, rc: RectCell, rounds: int = 2, *, fragments=False
) -> dict:
    """按矩形花回叠加。复原时晶格已选定，保留不足两成的碎片，掩膜为 0/1。"""
    h, w = mask.shape
    cw, ch = float(rc.u[0]), float(rc.v[1])
    if not (8 <= cw <= w and 8 <= ch <= h):
        raise ValueError("花回尺寸不合理，换一个候选或调整框选")
    size = (max(1, round(cw)), max(1, round(ch)))
    f_img = img.astype(np.float32)
    f_mask = mask.astype(np.float32)
    shear = cell_shear(rc)

    origins = []
    for j in range(-1, int(np.ceil(h / ch)) + 1):
        y0 = j * ch
        shift = j * rc.v[0]
        for i in range(
            int(np.floor((-cw - shift) / cw)), int(np.ceil((w - shift) / cw)) + 1
        ):
            origins.append([i * cw + shift, y0])

    # 每个方向只放得下一个完整花回时，窄边可能是接缝处唯一的第二份观测。
    sparse = w < 2 * cw and h < 2 * ch
    blocks, valids, keep = [], [], []
    for x0, y0 in origins:
        blk, ok = _extract(f_img, f_mask, x0, y0, size, shear, fragments=fragments)
        if ok.mean() >= 0.2 or ((sparse or fragments) and ok.any()):
            blocks.append(blk)
            valids.append(ok)
            keep.append([x0, y0])
    if fragments and not valids:
        return {
            "cell": np.zeros((*size[::-1], 3), np.uint8),
            "evidence": np.zeros(size[::-1], np.int32),
            "copies": 0,
            "consistency": None,
        }
    if not fragments and not any(ok.mean() >= 0.2 for ok in valids):
        raise ValueError("框选区域里放不下一个完整的花回")
    stack, valid = np.stack(blocks), np.stack(valids)
    med = _median(stack, valid)

    # 局部配准：每块相对中位数单元找亚像素位移，重新取块
    max_shift = max(1.0, min(3.0, 0.05 * min(size)))
    ref = cv2.cvtColor(np.nan_to_num(med, nan=0).astype(np.float32), cv2.COLOR_BGR2GRAY)
    win = cv2.createHanningWindow(size, cv2.CV_32F)
    full_blocks = sum(int(ok.mean() >= 0.5) for ok in valids)
    for n, (x0, y0) in enumerate(keep):
        if (sparse or fragments) and full_blocks < 2:  # 避免唯一完整块与自身配准
            break
        if valid[n].mean() < 0.5:
            continue
        g = cv2.cvtColor(stack[n], cv2.COLOR_BGR2GRAY)
        g = np.where(valid[n], g, ref).astype(np.float32)
        (dx, dy), resp = cv2.phaseCorrelate(ref, g, win)
        if resp > 0.05 and abs(dx) <= max_shift and abs(dy) <= max_shift and (dx or dy):
            stack[n], valid[n] = _extract(
                f_img, f_mask, x0 + dx, y0 + dy, size, shear, fragments=fragments
            )
            keep[n] = [x0 + dx, y0 + dy]
    med = _median(stack, valid)

    # 异常像素迭代：残差大的像素剔除后重叠
    for _ in range(rounds):
        resid = np.abs(stack - np.nan_to_num(med, nan=0)[None]).mean(axis=3)
        vals = resid[valid]
        if vals.size == 0:
            break
        scale = 1.4826 * float(np.median(vals)) + 1e-6
        accepted = valid & (resid <= max(3.0 * scale, 12.0))
        if sparse or fragments:
            _keep_interior(accepted, valid, keep, (h, w), shear)
        valid = accepted
        med = _median(stack, valid)

    evidence = valid.sum(axis=0).astype(np.int32)
    fill = (
        np.nanmean(med.reshape(-1, 3), axis=0)
        if np.isfinite(med).any()
        else np.zeros(3)
    )
    med = np.where(np.isnan(med), fill, med)
    return {
        "cell": np.clip(med, 0, 255).astype(np.uint8),
        "evidence": evidence,
        "copies": full_blocks,
        "consistency": consistency(stack, np.stack(valids), med),
    }


def consistency(stack: np.ndarray, valid: np.ndarray, med: np.ndarray) -> float | None:
    """完整的重复块与循环单元的相关系数中位数，缩到长边 128 再算，与对称判别同一尺度。
    真实的对称操作得分应当接近它。没有完整块时返回 None。"""
    full = [i for i in range(len(stack)) if valid[i].mean() >= 0.98]
    if not full:
        return None
    h, w = med.shape[:2]
    k = min(1.0, 128 / max(h, w))
    size = (max(8, round(w * k)), max(8, round(h * k)))

    def norm(img):
        g = cv2.resize(img.astype(np.float32), size, interpolation=cv2.INTER_AREA)
        g = g - g.mean()
        return g / (np.linalg.norm(g) + 1e-9)

    ref = norm(med)
    scores = [float((norm(stack[i]) * ref).sum()) for i in full]
    return float(np.median(scores))
