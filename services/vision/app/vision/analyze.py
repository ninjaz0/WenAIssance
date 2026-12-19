"""把一张工作图变成 `analysis` 契约要的结果。"""

import time

import cv2
import numpy as np

from . import frieze
from . import palette as palette_mod
from . import symmetry as sym
from .cell import fits, normalize, rotate, rotation_affine, stack_cell
from .lattice import MIN_EXPLAIN, MIN_SCORE, Lattice, search

ASSUMED_PX_PER_MM = 4.0
ROSETTE_CHECK = 0.5  # 第一候选的自相关得分或解释力低于它时检验团花
STRONG_ROSETTE = 0.8  # 团花旋转得分高于它时，不再当四方连续


def _fits(shape: tuple[int, int], lat: Lattice) -> bool:
    """单个候选切不出原胞或花回时只去掉它，不让整次解纹失败。"""
    try:
        return fits(shape, normalize(lat.a, lat.b))
    except ValueError:
        return False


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
    *,
    band: str | None = None,
    piece: tuple[str, list[int], int, int] | None = None,
) -> dict:
    w_mm = px[0] / ppm
    origin = {"source": source["id"]} if source else {}
    # 保留完整花回给点选母题换算坐标。非平移群只把基本区域放入图层。
    motifs = {"cell": {"kind": "raster", "href": href, "px": list(px), **origin}}
    background = []
    name, nx, ny = "cell", 1, 1
    if piece:
        url, size, nx, ny = piece
        name = "unit"
        motifs[name] = {"kind": "raster", "href": url, "px": size, **origin}
        if swatches and (px[0] % nx or px[1] % ny):
            # 半像素边界两侧的抗锯齿会叠成半透明细线。用实测的主色垫底。
            background.append({"id": "ground", "type": "fill", "color": "c1"})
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
        "motifs": motifs,
        "repeat": {"w": w_mm, "h": px[1] / ppm},
        "layers": [
            *background,
            {
                "id": "main",
                "type": "frieze" if band else "wallpaper",
                "group": band or "p1",
                "items": [
                    {"motif": name, "at": [0.5 / nx, 0.5 / ny], "size": w_mm / nx}
                ],
            },
        ],
        "provenance": {"parent": None, "ops": [], "ai": [], "human": []},
    }


def _pt(p) -> list[float]:
    return [round(float(p[0]), 2), round(float(p[1]), 2)]


def _ops_out(ops: list[dict], to_work) -> list[dict]:
    """把操作坐标换成工作图像素，按契约输出。to_work(点, 是否方向)。"""
    out = []
    for op in ops:
        item = {
            "type": op["type"],
            "score": round(float(np.clip(op["score"], 0, 1)), 3),
        }
        if "center" in op:
            item["center"] = _pt(to_work(op["center"], False))
        else:
            d = to_work(op["axis"]["dir"], True)
            d = d / max(float(np.hypot(*d)), 1e-9)
            item["axis"] = {
                "point": _pt(to_work(op["axis"]["point"], False)),
                "dir": _pt(d),
            }
        out.append(item)
    return out


def tile_mapper(rc, work_shape):
    """X 光高亮的花回：取工作图中心所在的那个花回，返回把单元坐标换到工作图的函数。

    花回原点与 stack_cell 的取块位置一致：第 j 行起点是 (j * v[0], j * 高)，行内按宽度排开。
    宽和高用浮点周期，不用单元图取整后的尺寸，否则行号、列号越大偏得越多。
    stack_cell 按整数尺寸原样裁块，单元图像素与旋转后的图一比一，四角按单元图尺寸算。
    返回的函数 to_work(点, 是否方向)：方向只做旋转，不加平移。
    """
    m, _ = rotation_affine(work_shape, rc.angle_deg)
    inv = cv2.invertAffineTransform(m)
    cw, ch = float(rc.u[0]), float(rc.v[1])
    cx, cy = m @ np.array([work_shape[1] / 2, work_shape[0] / 2, 1.0])
    j = np.floor(cy / ch)
    row = j * float(rc.v[0])
    origin = np.array([row + np.floor((cx - row) / cw) * cw, j * ch])

    def to_work(p, direction: bool):
        p = np.asarray(p, float)
        if direction:
            return inv[:, :2] @ p
        return inv @ np.append(p + origin, 1.0)

    return to_work


def cell_quad(to_work, cell_shape) -> list[list[float]]:
    """单元图四角（左上、右上、右下、左下）在工作图上的位置。"""
    h, w = cell_shape[:2]
    return [_pt(to_work((x, y), False)) for x, y in ((0, 0), (w, 0), (w, h), (0, h))]


def wallpaper_symmetry(cell, rc, to_work, consistency) -> tuple[dict, list[str]]:
    """在循环单元上判别，中心和轴换到 X 光高亮的那个花回里。"""
    res = sym.wallpaper(cell, rc.kind, consistency)
    warnings = []
    if res.group is None:
        warnings.append("对称群判别不出来，只列出通过检验的操作")
    confidence = res.confidence
    if not rc.exact:
        warnings.append("斜格只检验了 2 次旋转")
        confidence = min(confidence, 0.5)  # 斜格的循环单元只是近似
    return {
        "group": res.group,
        "confidence": confidence,
        "ops": _ops_out(res.ops, to_work),
    }, warnings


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
    info = {}
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    mask = np.ones((h, w), np.uint8)
    ros = None
    allow_rosette = True
    if lattices is None:
        lattices, info = search(gray, mask)
        # 平行条纹也可能绕中心转 180° 后重合。全图等灰度时仍可按颜色检测团花。
        allow_rosette = info.get("gradient_directions") != 1
        # 切不出合理花回的候选（过窄、超出工作图）直接去掉，不交给用户切换
        lattices = [lat for lat in lattices if _fits((h, w), lat)]
        # 默认候选必须有足够的重复块可验证。手动切换直接使用记录，不走这里。
        for index, lat in enumerate(lattices):
            if (
                lat.score >= MIN_SCORE
                and lat.explain is not None
                and lat.explain >= MIN_EXPLAIN
            ):
                lattices = lattices[index:]
                break
        else:
            lattices = []
        # 晶格很弱时看是不是一朵团花：单朵团花的花瓣也会在自相关里出峰，
        # 平移后还能和别处的花瓣部分重合，所以解释力不高时也要检验
        if lattices and min(lattices[0].score, lattices[0].explain) < ROSETTE_CHECK:
            ros = sym.rosette(work)
            if ros is not None and ros.score >= STRONG_ROSETTE:
                lattices = []
        if allow_rosette:
            bands = frieze.periods(gray, lattices[0] if lattices else None)
            if bands and (
                ros is None or ros.score < STRONG_ROSETTE or bands[0].score >= 0.9
            ):
                lattices = bands
                info = {}
    ppm = px_per_mm or ASSUMED_PX_PER_MM
    if not px_per_mm:
        warnings.append("实物尺寸未知，花回按每毫米 4 像素估算")

    out_lattices, cell_info, swatches = [], None, []
    if lattices:
        if info.get("evidence") == "edges":
            warnings.append(
                "图中花回重复较少，已根据相对两边的重合估计周期，请核对平铺接缝"
            )
        elif info.get("evidence") == "texture":
            warnings.append(
                "按局部织纹估计循环单元，可能遗漏较大的主纹，请对照原图确认"
            )
        chosen = min(max(chosen, 0), len(lattices) - 1)
        band = piece = None
        if not lattices[chosen].b.any():
            composition = "frieze"
            res, found, to_work = frieze.extract(
                work, lattices[chosen].a, primitive=chosen == 0
            )
            symmetry = {
                "group": found.group,
                "confidence": found.confidence,
                "ops": _ops_out(found.ops, to_work),
            }
            band = found.group or "p1"
            if chosen:
                warnings.append(
                    "当前选用倍周期，仅按平移生成带饰。请切回第一候选查看群名"
                )
            elif not found.group:
                warnings.append("带饰群证据不足，保留完整循环单元，仅按平移生成带饰")
            if found.trim:
                warnings.append("带边不对齐，循环单元仅保留对称轴两侧共同可见的部分")
            if band != "p1":
                unit, nx, ny = frieze.fundamental(res["cell"], band)
                url = storage.save(f"cells/{an_id}-unit.png", png(unit))
                piece = (url, list(unit.shape[1::-1]), nx, ny)
            kinds = ["rect"] * len(lattices)
            estimates = [round(1 / max(abs(lat.a) / [w, h])) for lat in lattices]
        else:
            composition = "wallpaper"
            rcs = [normalize(lat.a, lat.b) for lat in lattices]
            rc = rcs[chosen]
            rimg, rmask = rotate(work, mask, rc.angle_deg)
            res = stack_cell(rimg, rmask, rc)
            to_work = tile_mapper(rc, (h, w))
            if not rc.exact:
                warnings.append("斜格暂不支持，已用位图近似")
            if abs(rc.angle_deg) >= 0.3:
                warnings.append(f"已把图旋转 {rc.angle_deg:.1f} 度，让花回横平竖直")
            symmetry, sym_warnings = wallpaper_symmetry(
                res["cell"], rc, to_work, res["consistency"]
            )
            warnings.extend(sym_warnings)
            kinds = [r.kind for r in rcs]
            estimates = [round(w * h / max(lat.area, 1)) for lat in lattices]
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
            "quad": cell_quad(to_work, cell.shape),
        }
        for i, lat in enumerate(lattices):
            out_lattices.append(
                {
                    "a": _vec(lat.a),
                    "b": _vec(lat.b),
                    "kind": kinds[i],
                    "score": round(lat.score, 3),
                    "copies": res["copies"] if i == chosen else estimates[i],
                }
            )
        swatches = palette_mod.extract(cell, evidence)
        draft = _draft(
            an_id,
            cell_url,
            (cell.shape[1], cell.shape[0]),
            swatches,
            source,
            ppm,
            band=band,
            piece=piece,
        )
    else:
        swatches = palette_mod.extract(work)
        draft = _draft(an_id, work_url, (w, h), swatches, source, ppm)
        chosen = None
        if ros is None and allow_rosette:
            ros = sym.rosette(work)
        if ros is not None:
            composition = "rosette"
            symmetry = {
                "group": ros.group,
                "confidence": ros.confidence,
                "ops": _ops_out(ros.ops, lambda p, _d: np.asarray(p, float)),
            }
        else:
            composition = "unknown"
            symmetry = None
            if "single_shift" in info:
                x, y = map(abs, info["single_shift"])
                direction = (
                    "近水平" if y < x * 0.1 else "近竖直" if x < y * 0.1 else "倾斜"
                )
                warnings.append(
                    f"仅在{direction}方向检测到约 {np.hypot(x, y):.0f} 像素的重复，另一方向证据不足。"
                    "已保留工作图，请扩大框选以包含更多花回"
                )
            else:
                warnings.append(
                    "没有找到重复结构，整张图作为一个位图母题。可以缩小框选再试"
                )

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
        "symmetry": symmetry,
        "palette": swatches,
        "motifs": [],
        "px_per_mm": px_per_mm,
        "wenpu_draft": draft,
        "warnings": warnings,
        "timing_ms": int((time.perf_counter() - started) * 1000),
    }
