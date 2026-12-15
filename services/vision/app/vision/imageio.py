"""解码、框选拉正、缩放到工作图。"""

import math

import cv2
import numpy as np

from .geom import cross

WORK_LONG_SIDE = 1400
ROI_SHAPE = "框选需要 type 为 rect 或 quad，并给出四个点"


class ImageError(ValueError):
    """用户输入的图片或框选不可用，接口回 422。"""


def decode(data: bytes) -> np.ndarray:
    """解码为 BGR uint8。带透明通道的图铺白底。"""
    if not data:
        raise ImageError("上传的图片是空文件")
    buf = np.frombuffer(data, np.uint8)
    try:
        img = cv2.imdecode(buf, cv2.IMREAD_UNCHANGED)
    except cv2.error:
        img = None
    if img is None:
        raise ImageError("无法解码图片，请上传 JPG 或 PNG")
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    elif img.shape[2] == 4:
        alpha = img[:, :, 3:4].astype(np.float32) / 255
        img = (img[:, :, :3] * alpha + 255 * (1 - alpha)).astype(np.uint8)
    if img.dtype != np.uint8:
        img = cv2.convertScaleAbs(img, alpha=255.0 / max(1, int(img.max())))
    return img


def full_roi(img: np.ndarray) -> dict:
    h, w = img.shape[:2]
    return {"type": "rect", "points": [[0, 0], [w, 0], [w, h], [0, h]]}


def _coord(v: object) -> float:
    """JSON 里的坐标必须是有限的数字。字符串、布尔、null、NaN、Infinity 都不收。"""
    if isinstance(v, bool) or not isinstance(v, int | float):
        raise ImageError("框选坐标必须是数字")
    try:
        f = float(v)
    except OverflowError:
        f = math.inf
    if not math.isfinite(f):
        raise ImageError("框选坐标必须是有限的数字")
    return f


def validate_roi(roi: object, shape: tuple[int, int]) -> np.ndarray:
    if not isinstance(roi, dict) or roi.get("type") not in ("rect", "quad"):
        raise ImageError(ROI_SHAPE)
    points = roi.get("points")
    if not (
        isinstance(points, list)
        and len(points) == 4
        and all(isinstance(p, list) and len(p) == 2 for p in points)
    ):
        raise ImageError(ROI_SHAPE)
    pts = np.array([[_coord(x), _coord(y)] for x, y in points], np.float64)
    h, w = shape
    pts[:, 0] = pts[:, 0].clip(0, w)
    pts[:, 1] = pts[:, 1].clip(0, h)
    area = 0.5 * abs(cross(pts[2] - pts[0], pts[3] - pts[1]))
    if area < 64 * 64:
        raise ImageError("框选区域太小")
    return pts


def to_work(img: np.ndarray, roi: dict) -> tuple[np.ndarray, float]:
    """按框选裁剪或透视拉正，长边缩到 1400 以内。返回工作图和相对原图的缩放比例。"""
    pts = validate_roi(roi, img.shape[:2])
    tl, tr, br, bl = pts
    width = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
    height = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2
    scale = min(1.0, WORK_LONG_SIDE / max(width, height))
    out_w, out_h = max(1, round(width * scale)), max(1, round(height * scale))
    dst = np.array([[0, 0], [out_w, 0], [out_w, out_h], [0, out_h]], np.float32)
    if roi["type"] == "rect":
        x0, y0 = pts.min(axis=0)
        x1, y1 = pts.max(axis=0)
        crop = img[int(y0) : int(np.ceil(y1)), int(x0) : int(np.ceil(x1))]
        work = cv2.resize(crop, (out_w, out_h), interpolation=cv2.INTER_AREA)
    else:
        m = cv2.getPerspectiveTransform(pts.astype(np.float32), dst)
        work = cv2.warpPerspective(
            img,
            m,
            (out_w, out_h),
            flags=cv2.INTER_AREA,
            borderMode=cv2.BORDER_REPLICATE,
        )
    return work, scale
