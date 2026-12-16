"""把一张工作图变成 `analysis` 契约要的结果。"""

import time

import cv2
import numpy as np

from . import palette as palette_mod
from .cell import fits, normalize, rotate, stack_cell
from .lattice import Lattice, search

ASSUMED_PX_PER_MM = 4.0
MIN_SCORE = 0.25


def png(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError("PNG 编码失败")
    return buf.tobytes()


def _vec(v: np.ndarray) -> list[float]:
    return [round(float(v[0]), 2), round(float(v[1]), 2)]


def lattices_from(analysis: dict) -> list[Lattice]:
    return [
        Lattice(np.array(x["a"], float), np.array(x["b"], float), x["score"])
        for x in analysis["lattices"]
    ]


def _draft(
    an_id: str,
    href: str,
    px: tuple[int, int],
    swatches: list[dict],
    source: dict | None,
    ppm: float,
) -> dict:
    w_mm = px[0] / ppm
    return {
        "version": "0.1",
        "id": f"wp_{an_id}",
        "name": f"{source['title']}（解纹草稿）" if source else "解纹草稿",
        "unit": "mm",
        "sources": [source] if source else [],
        "palette": [
            {
                "id": f"c{i + 1}",
                "hex": s["hex"],
                "name": s["name"],
                "approx": s["approx"],
            }
            for i, s in enumerate(swatches)
        ],
        "motifs": {
            "cell": {
                "kind": "raster",
                "href": href,
                "px": [int(px[0]), int(px[1])],
                **({"source": source["id"]} if source else {}),
            }
        },
        "repeat": {"w": w_mm, "h": px[1] / ppm},
        "layers": [
            {
                "id": "main",
                "type": "wallpaper",
                "group": "p1",
                "items": [{"motif": "cell", "at": [0.5, 0.5], "size": w_mm}],
            }
        ],
        "provenance": {"parent": None, "ops": [], "ai": [], "human": []},
    }


def run(
    work: np.ndarray,
    *,
    an_id: str,
    img_id: str,
    scale: float,
    roi: dict,
    source: dict | None,
    px_per_mm: float | None,
    storage,
    work_url: str,
    chosen: int = 0,
    lattices: list[Lattice] | None = None,
    started: float | None = None,
) -> dict:
    started = started or time.perf_counter()
    warnings: list[str] = []
    h, w = work.shape[:2]
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    mask = np.ones((h, w), np.uint8)
    if lattices is None:
        lattices, _ = search(gray, mask)
        if not lattices or lattices[0].score < MIN_SCORE:
            lattices = []
        # 切不出合理花回的候选（过窄、超出工作图）直接去掉，不交给用户切换
        lattices = [lat for lat in lattices if fits((h, w), normalize(lat.a, lat.b))]
    ppm = px_per_mm or ASSUMED_PX_PER_MM
    if not px_per_mm:
        warnings.append("实物尺寸未知，花回按每毫米 4 像素估算")

    out_lattices, cell_info, swatches = [], None, []
    if lattices:
        chosen = min(max(chosen, 0), len(lattices) - 1)
        rcs = [normalize(lat.a, lat.b) for lat in lattices]
        rc = rcs[chosen]
        rimg, rmask = rotate(work, mask, rc.angle_deg)
        res = stack_cell(rimg, rmask, rc)
        cell, evidence = res["cell"], res["evidence"]
        emax = int(evidence.max())
        ev_img = (evidence * (255.0 / max(emax, 1))).astype(np.uint8)
        suffix = f"-{chosen}" if chosen else ""
        cell_url = storage.save(f"cells/{an_id}{suffix}.png", png(cell))
        ev_url = storage.save(f"cells/{an_id}{suffix}-evidence.png", png(ev_img))
        cell_info = {
            "image": cell_url,
            "width": int(cell.shape[1]),
            "height": int(cell.shape[0]),
            "evidence": ev_url,
            "evidence_max": emax,
        }
        for i, (lat, r) in enumerate(zip(lattices, rcs, strict=True)):
            copies = (
                res["copies"] if i == chosen else int(round(w * h / max(lat.area, 1)))
            )
            out_lattices.append(
                {
                    "a": _vec(lat.a),
                    "b": _vec(lat.b),
                    "kind": r.kind,
                    "score": round(lat.score, 3),
                    "copies": copies,
                }
            )
        if not rc.exact:
            warnings.append("斜格暂不支持，已用位图近似")
        if abs(rc.angle_deg) >= 0.3:
            warnings.append(f"已把图旋转 {rc.angle_deg:.1f} 度，让花回横平竖直")
        swatches = palette_mod.extract(cell, evidence)
        draft = _draft(
            an_id, cell_url, (cell.shape[1], cell.shape[0]), swatches, source, ppm
        )
        composition = "wallpaper"
    else:
        swatches = palette_mod.extract(work)
        draft = _draft(an_id, work_url, (w, h), swatches, source, ppm)
        composition = "unknown"
        chosen = None
        warnings.append("没有找到重复结构，整张图作为一个位图母题。可以缩小框选再试")

    return {
        "version": "0.1",
        "id": an_id,
        "image": {
            "id": img_id,
            "width": int(w),
            "height": int(h),
            "scale": round(float(scale), 6),
        },
        "source": source,
        "roi": roi,
        "composition": composition,
        "lattices": out_lattices,
        "chosen": chosen if out_lattices else None,
        "cell": cell_info,
        "symmetry": None,
        "palette": swatches,
        "motifs": [],
        "px_per_mm": px_per_mm,
        "wenpu_draft": draft,
        "warnings": warnings,
        "timing_ms": int((time.perf_counter() - started) * 1000),
    }
