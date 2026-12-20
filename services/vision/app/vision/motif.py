"""点选母题：按色卡量化，取点中的那一块花纹，转成矢量路径（PLAN 8.1 第 10 步）。

做法：
1. 循环单元先做 3×3 中值滤波，再把每个像素归到色卡里最近的颜色（Lab 色差）。
   色卡第一色面积最大，当作底色。
2. 非底色像素按 8 邻接连通。循环单元会平铺，所以先铺成 3×3，取中间那块里
   点中位置所在的连通块，跨花回边界的母题也能完整抠出来。连通块比一个花回还大时，
   说明花纹连成了一片，退一步只取同色的连通块；还是太大就报错。
3. 矢量化用 OpenCV 轮廓：先画整块剪影（用块内面积最大的颜色），再按面积从大到小
   叠上其余颜色。轮廓用 approxPolyDP 化简，再用中点二次曲线抹圆锯齿。
   外轮廓和洞的绕向相反，按默认的 nonzero 规则就能画出洞。
4. 把输出的二次曲线按图层顺序采样，按像素覆盖率和量化结果比。一致率低于 MIN_AGREE
   或点数过多时判为失败，`svg` 为 null，调用方保留位图母题。

坐标都是循环单元图的像素，bbox 可以为负或超出单元，表示母题跨过了花回边界。
"""

from dataclasses import dataclass

import cv2
import numpy as np

MIN_AREA = 24  # 母题至少这么多像素
MIN_SPECK = 4  # 比这小的色块和洞忽略
EPSILON = 0.5  # approxPolyDP 的容差，像素
MIN_AGREE = 0.85
MAX_POINTS = 6000


class MotifError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass
class Picked:
    bbox: tuple[int, int, int, int]  # 单元图像素 [x, y, 宽, 高]
    image: np.ndarray  # bbox 内的 BGR 像素
    mask: np.ndarray  # bbox 内属于母题的像素
    labels: np.ndarray  # bbox 内每个像素的色卡序号


def _lab(bgr: np.ndarray) -> np.ndarray:
    pixels = bgr.reshape(-1, 1, 3).astype(np.float32) / 255
    return cv2.cvtColor(pixels, cv2.COLOR_BGR2LAB).reshape(-1, 3)


def quantize(
    img: np.ndarray, hexes: list[str], *, observed: np.ndarray | None = None
) -> np.ndarray:
    """每个像素归到最近的色卡颜色，返回色卡序号图。"""
    bgr = np.array([list(bytes.fromhex(h[1:]))[::-1] for h in hexes], np.uint8)
    filtered = cv2.medianBlur(img, 3)
    if observed is not None:
        # 复原稿的无证据占位色不能进入邻近实物的中值滤波。
        edge = observed & (cv2.erode(observed.astype(np.uint8), None) == 0)
        filtered[edge] = img[edge]
    pixels = _lab(filtered)
    best = np.full(len(pixels), np.inf, np.float32)
    labels = np.zeros(len(pixels), np.int32)
    # 逐色比较，整张工作图也不会一次占用几百兆内存
    for i, color in enumerate(_lab(bgr)):
        dist = ((pixels - color) ** 2).sum(axis=1)
        closer = dist < best
        best[closer], labels[closer] = dist[closer], i
    return labels.reshape(img.shape[:2])


def _component(binary: np.ndarray, x: int, y: int):
    n, comp, stats, _ = cv2.connectedComponentsWithStats(
        binary.astype(np.uint8), connectivity=8
    )
    cid = int(comp[y, x])
    return comp == cid, tuple(int(v) for v in stats[cid][:4])


def pick(
    img: np.ndarray,
    hexes: list[str],
    x: float,
    y: float,
    tile: bool,
    *,
    band: bool = False,
) -> Picked:
    """取点中的母题。带饰只在左右相接，上下两条带边互不连通。"""
    if not hexes:
        raise MotifError("no_palette", "没有色卡，无法区分花纹和底色")
    h, w = img.shape[:2]
    px, py = int(np.floor(x)), int(np.floor(y))
    if not (0 <= px < w and 0 <= py < h):
        raise MotifError("invalid_input", f"点选位置超出图片范围（{w} × {h}）")
    labels = quantize(img, hexes)
    if labels[py, px] == 0:
        raise MotifError("ground", "点到了底色，请点在花纹上")
    if tile:
        rows = 1 if band else 3
        labels_big, img_big, ox, oy = (
            np.tile(labels, (rows, 3)),
            np.tile(img, (rows, 3, 1)),
            w,
            0 if band else h,
        )
    else:
        labels_big, img_big, ox, oy = labels, img, 0, 0
    cx, cy = px + ox, py + oy

    mask, (bx, by, bw, bh) = _component(labels_big != 0, cx, cy)
    if tile and (bw > w or bh > h):
        # 花纹连成了一片，只取同色的一块
        mask, (bx, by, bw, bh) = _component(labels_big == labels[py, px], cx, cy)
        if bw > w or bh > h:
            raise MotifError(
                "too_large",
                "这块花纹和周围连成一片，抠不出单个母题。换个位置点，或换一个晶格候选",
            )
    crop = (slice(by, by + bh), slice(bx, bx + bw))
    mask = mask[crop]
    if int(mask.sum()) < MIN_AREA:
        raise MotifError("too_small", "点中的花纹太小，请点在更大的色块上")
    return Picked(
        (bx - ox, by - oy, bw, bh), img_big[crop].copy(), mask, labels_big[crop]
    )


def cutout(picked: Picked, ground: str | None = None) -> np.ndarray:
    """同一透明度的母题位图和底色剪影（BGRA），剪影不填母题内部的孔洞。"""
    alpha = np.where(picked.mask, 255, 0).astype(np.uint8)
    image = picked.image
    if ground is not None:
        image = np.full_like(image, list(bytes.fromhex(ground[1:]))[::-1])
    return np.dstack([image, alpha])


def _clean(mask: np.ndarray) -> np.ndarray:
    """去掉面积小于 MIN_SPECK 的碎块。"""
    n, comp, stats, _ = cv2.connectedComponentsWithStats(
        mask.astype(np.uint8), connectivity=8
    )
    keep = np.zeros(n, bool)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= MIN_SPECK
    return keep[comp]


def _polygons(mask: np.ndarray) -> list[np.ndarray]:
    """沿像素边界取轮廓，外轮廓为正，洞取反。"""
    # 每个像素扩为 2×2，四个角在加一圈留白后整除 2，恰好落到原像素的四角。
    # 直接连接像素中心会让细线两侧各缩半个像素。
    enlarged = cv2.resize(
        mask.astype(np.uint8), None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST
    )
    padded = np.pad(enlarged, 1)
    contours, hierarchy = cv2.findContours(
        padded, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE
    )
    out = []
    for i, contour in enumerate(contours):
        border = contour // 2
        if abs(cv2.contourArea(border)) < MIN_SPECK:
            continue
        approx = cv2.approxPolyDP(border, EPSILON, True)[:, 0, :].astype(float)
        if len(approx) < 3:
            continue
        outer = hierarchy[0][i][3] == -1
        area = cv2.contourArea(approx.astype(np.float32), oriented=True)
        if (area < 0) == outer:
            approx = approx[::-1]
        out.append(approx)
    return out


def _num(v: float) -> str:
    text = f"{v:.1f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def _curves(polygons: list[np.ndarray]):
    for pts in polygons:
        ends = (pts + np.roll(pts, -1, axis=0)) / 2
        yield pts, ends


def _path_d(polygons: list[np.ndarray]) -> str:
    """每个多边形用中点二次曲线连起来：从一条边的中点出发，以顶点为控制点。"""
    parts = []
    for pts, mids in _curves(polygons):
        seg = [f"M{_num(mids[-1][0])} {_num(mids[-1][1])}"]
        for p, m in zip(pts, mids, strict=True):
            seg.append(f"Q{_num(p[0])} {_num(p[1])} {_num(m[0])} {_num(m[1])}")
        parts.append("".join(seg) + "Z")
    return "".join(parts)


def _coverage(shape: tuple[int, int], polygons: list[np.ndarray]) -> np.ndarray:
    """按 SVG 的起点、控制点和终点采样二次曲线，缩回每像素的覆盖比例。"""
    h, w = shape
    scale = 8 if max(h, w) <= 512 else 4
    layer = np.zeros((h * scale, w * scale), np.uint8)
    loops = []
    for controls, ends in _curves(polygons):
        starts = np.roll(ends, 1, axis=0)
        # 二次曲线等分后的弦误差至多为二阶差分长度的 1/(4n²)。
        bend = np.linalg.norm(starts - 2 * controls + ends, axis=1).max()
        steps = max(2, int(np.ceil(np.sqrt(bend * scale))))
        t = np.arange(steps)[None, :, None] / steps
        points = (
            (1 - t) ** 2 * starts[:, None]
            + 2 * (1 - t) * t * controls[:, None]
            + t**2 * ends[:, None]
        )
        loops.append(np.rint(points.reshape(-1, 2) * scale - 0.5).astype(np.int32))
    cv2.fillPoly(layer, loops, 255)
    return (
        cv2.resize(layer, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    )


def vectorize(picked: Picked, hexes: list[str]) -> tuple[str | None, float]:
    """返回 (SVG 文本或 None, 与量化结果的一致率)。"""
    mask, labels = picked.mask, picked.labels
    h, w = mask.shape
    ids, counts = np.unique(labels[mask], return_counts=True)
    order = [int(i) for i in ids[np.argsort(-counts, kind="stable")]]

    layers = [(order[0], _polygons(mask))]
    for color in order[1:]:
        part = _clean(mask & (labels == color))
        if part.any():
            layers.append((color, _polygons(part)))
    layers = [(c, polys) for c, polys in layers if polys]
    if not layers:
        return None, 0.0

    if sum(len(p) for _, polys in layers for p in polys) > MAX_POINTS:
        return None, 0.0
    # 后画的颜色按覆盖率遮住下层。漏画、越界和串色都扣分。
    matched = np.zeros(mask.shape, np.float32)
    alpha = np.zeros_like(matched)
    for color, polys in layers:
        coverage = _coverage(mask.shape, polys)
        matched = (1 - coverage) * matched + coverage * (mask & (labels == color))
        alpha = (1 - coverage) * alpha + coverage
    agree = float(matched.sum() / np.maximum(mask, alpha).sum())
    if agree < MIN_AGREE:
        return None, agree

    body = "".join(
        f'<path d="{_path_d(polys)}" fill="{hexes[color]}"/>' for color, polys in layers
    )
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" '
        f'width="{w}" height="{h}">{body}</svg>'
    )
    return svg, agree
