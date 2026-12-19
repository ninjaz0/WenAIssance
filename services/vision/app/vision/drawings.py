"""复原图与量化矢量稿。无观测像素始终保留斜线，不把临时填充值当作实物。"""

import base64

import cv2
import numpy as np

from . import motif, palette
from .analyze import png

PAPER = "#F7F5ED"
WASH = "#F4E8DE"
INK = "#233D39"
HATCH = "#A33824"


def _contours(mask: np.ndarray) -> str:
    """沿像素边缘描出闭合轮廓，保留单像素小孔和细线。"""
    enlarged = cv2.resize(
        mask.astype(np.uint8), None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST
    )
    contours, _ = cv2.findContours(enlarged, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    paths = []
    for contour in contours:
        points = (contour + 1) // 2
        points = cv2.approxPolyDP(points, 0.45, True).reshape(-1, 2)
        paths.append("M" + " ".join(f"{x} {y}" for x, y in points) + "Z")
    return "".join(paths)


def _drawings(cell: np.ndarray, evidence: np.ndarray) -> tuple[str, str]:
    h, w = evidence.shape
    missing = evidence == 0
    hexes = [s["hex"] for s in palette.extract(cell, evidence)]
    line, color = [], []
    if hexes:
        labels = motif.quantize(cell, hexes, observed=~missing)
        for i, fill in enumerate(hexes):
            path = _contours((labels == i) & ~missing)
            if path:
                color.append(
                    f'<path fill="{fill}" shape-rendering="crispEdges" d="{path}"/>'
                )
                line.append(
                    f'<path fill="none" stroke="{INK}" stroke-width="0.8" d="{path}"/>'
                )
    hatch = ""
    if missing.any():
        hatch = (
            '<defs><pattern id="missing" width="8" height="8" patternUnits="userSpaceOnUse">'
            f'<rect width="8" height="8" fill="{WASH}"/>'
            f'<path d="M-1 1L1 -1M-1 9L9 -1M7 9L9 7" stroke="{HATCH}" stroke-width="2"/>'
            f'</pattern></defs><path fill="url(#missing)" d="{_contours(missing)}"/>'
        )

    def svg(title: str, paths: list[str]) -> str:
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
            f'viewBox="0 0 {w} {h}" fill-rule="evenodd">'
            f"<title>{title}（实物结构复原，斜线表示无观测）</title>"
            f'<rect width="{w}" height="{h}" fill="{PAPER}"/>'
            + "".join(paths)
            + hatch
            + "</svg>"
        )

    return svg("复原线稿", line), svg("复原色稿", color)


def _encoded(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def render(cell: np.ndarray, evidence: np.ndarray) -> dict:
    """PNG 供预览。逐像素计数单独传输，不受灰度量化和斜线影响。"""
    line, color = _drawings(cell, evidence)
    maximum = int(evidence.max())
    gray = np.rint(evidence * (255 / max(maximum, 1))).astype(np.uint8)
    view = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    image = cell.copy()
    y, x = np.nonzero(evidence == 0)
    stripe = (x + y) % 8 < 2
    for target in (view, image):
        target[y, x] = list(bytes.fromhex(WASH[1:]))[::-1]
        target[y[stripe], x[stripe]] = list(bytes.fromhex(HATCH[1:]))[::-1]

    return {
        "cell": _encoded(png(image)),
        "evidence": _encoded(png(view)),
        "counts": _encoded(evidence.astype("<u4").tobytes()),
        "line": line,
        "color": color,
    }
