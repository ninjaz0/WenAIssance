"""解纹接口：POST /api/analyze、/api/analyze/{id}/choose 和 /api/analyze/{id}/motif。"""

import json
import math
import time
import uuid
from typing import Annotated

import cv2
from fastapi import APIRouter, File, Form, Request, UploadFile
from pydantic import BaseModel, Field

from ..core.cache import HIT_WARNING, ResultCache, make_key
from ..core.contracts import check_input, check_output
from ..core.errors import ApiError
from ..vision import analyze as engine
from ..vision import motif as motif_mod
from ..vision.imageio import ImageError, decode, full_roi, to_work

router = APIRouter(tags=["analyze"])

MAX_UPLOAD = 25 * 1024 * 1024


def _ext(data: bytes) -> str:
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return ".bin"


def _parse_json(text: str | None, field: str):
    if text is None or not text.strip():
        return None
    try:
        # Python 默认接受 NaN、Infinity，它们不是合法 JSON，回给前端会解析失败
        return json.loads(text, parse_constant=_reject_constant)
    except ValueError as exc:  # 含 JSONDecodeError
        raise ApiError(422, "invalid_input", f"{field} 不是合法的 JSON") from exc


def _reject_constant(name: str):
    raise ValueError(f"不支持 {name}")


def _record_path(request: Request, an_id: str):
    if not an_id.startswith("an_") or not an_id[3:].isalnum():
        raise ApiError(404, "not_found", "没有这个解纹结果")
    return request.app.state.settings.var_dir / "analyses" / f"{an_id}.json"


def _save_record(request: Request, analysis: dict) -> None:
    path = _record_path(request, analysis["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(analysis, ensure_ascii=False), encoding="utf-8", newline="\n"
    )


@router.post("/api/analyze")
def analyze(
    request: Request,
    file: UploadFile = File(..., description="纹样照片，JPG 或 PNG"),
    roi: str | None = Form(
        None,
        description='框选，JSON：{"type":"rect"|"quad","points":[[x,y]×4]}，原图像素',
    ),
    px_per_mm: float | None = Form(
        None, description="已知实物尺寸时，工作图每毫米多少像素"
    ),
    source: str | None = Form(None, description="图片出处，JSON，符合 source 契约"),
) -> dict:
    started = time.perf_counter()
    data = file.file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise ApiError(413, "too_large", "图片不能超过 25 MB")
    if px_per_mm is not None and not (math.isfinite(px_per_mm) and px_per_mm > 0):
        raise ApiError(422, "invalid_input", "px_per_mm 必须是大于 0 的有限数字")
    src = _parse_json(source, "source")
    if src is not None:
        check_input("source", src)
    roi_obj = _parse_json(roi, "roi")
    cache = ResultCache(
        request.app.state.settings.var_dir, "analyze", request.app.state.storage
    )
    cache_key = make_key(data, {"roi": roi_obj, "px_per_mm": px_per_mm, "source": src})
    if (hit := cache.get(cache_key, contract="analysis")) is not None:
        return _from_cache(request, hit, started)
    try:
        img = decode(data)
        if roi_obj is None:  # 只有不传、空串或 null 才算整张图；{} 之类按框选校验
            roi_obj = full_roi(img)
        work, scale = to_work(img, roi_obj)
    except ImageError as exc:
        raise ApiError(422, "bad_image", str(exc)) from exc

    storage = request.app.state.storage
    key = uuid.uuid4().hex[:12]
    an_id, img_id = f"an_{key}", f"img_{key}"
    storage.save(f"uploads/{img_id}{_ext(data)}", data)
    ok, buf = cv2.imencode(".png", work)
    work_url = storage.save(f"work/{an_id}.png", buf.tobytes())

    result = engine.run(
        work,
        an_id=an_id,
        img_id=img_id,
        scale=scale,
        roi={
            "type": roi_obj["type"],
            "points": [[float(x), float(y)] for x, y in roi_obj["points"]],
        },
        source=src,
        px_per_mm=px_per_mm,
        storage=storage,
        work_url=work_url,
        started=started,
    )
    check_output("analysis", result)
    _save_record(request, result)
    cache.put(cache_key, result)
    return result


def _from_cache(request: Request, hit: dict, started: float) -> dict:
    """返回第一次的结果。记录恢复成默认候选，耗时按本次实际计，并明示来自缓存。"""
    hit["timing_ms"] = int((time.perf_counter() - started) * 1000)
    hit["warnings"] = [*hit["warnings"], HIT_WARNING]
    check_output("analysis", hit)
    _save_record(request, hit)
    return hit


class Choose(BaseModel):
    index: int


@router.post("/api/analyze/{an_id}/choose")
def choose(request: Request, an_id: str, body: Choose) -> dict:
    started = time.perf_counter()
    path = _record_path(request, an_id)
    if not path.exists():
        raise ApiError(404, "not_found", "没有这个解纹结果")
    prev = json.loads(path.read_text("utf-8"))
    if not prev["lattices"]:
        raise ApiError(409, "no_lattice", "这张图没有晶格候选可切换")
    if not 0 <= body.index < len(prev["lattices"]):
        raise ApiError(
            422, "invalid_input", f"index 只能是 0 到 {len(prev['lattices']) - 1}"
        )
    storage = request.app.state.storage
    work_url = f"/files/work/{an_id}.png"
    work = cv2.imread(str(storage.path_for(f"work/{an_id}.png")), cv2.IMREAD_COLOR)
    if work is None:
        raise ApiError(410, "gone", "工作图已被清理，请重新上传")
    try:
        result = _run_choose(work, an_id, prev, storage, work_url, body.index, started)
    except ValueError as exc:  # 该候选切不出合理的花回
        raise ApiError(422, "bad_lattice", str(exc)) from exc
    check_output("analysis", result)
    _save_record(request, result)
    return result


def _run_choose(work, an_id, prev, storage, work_url, index, started) -> dict:
    return engine.run(
        work,
        an_id=an_id,
        img_id=prev["image"]["id"],
        scale=prev["image"]["scale"],
        roi=prev["roi"],
        source=prev["source"],
        px_per_mm=prev["px_per_mm"],
        storage=storage,
        work_url=work_url,
        chosen=index,
        lattices=engine.lattices_from(prev),
        started=started,
    )


Coord = Annotated[float, Field(allow_inf_nan=False)]


class MotifPick(BaseModel):
    x: Coord
    y: Coord


@router.post("/api/analyze/{an_id}/motif")
def motif(request: Request, an_id: str, body: MotifPick) -> dict:
    """点选母题。坐标是循环单元图的像素；没有循环单元时是工作图的像素。

    返回一个 `analysis` 的母题：`mask` 是母题外框内的透明底位图，`svg` 是矢量化结果，
    矢量化效果不好时为 null，调用方改用 `mask` 当位图母题。结果同时追加到解纹记录里。
    """
    path = _record_path(request, an_id)
    if not path.exists():
        raise ApiError(404, "not_found", "没有这个解纹结果")
    record = json.loads(path.read_text("utf-8"))
    storage = request.app.state.storage
    cell = record["cell"]
    relative = cell["image"].removeprefix("/files/") if cell else f"work/{an_id}.png"
    img = cv2.imread(str(storage.path_for(relative)), cv2.IMREAD_COLOR)
    if img is None:
        raise ApiError(410, "gone", "循环单元图已被清理，请重新解纹")
    hexes = [s["hex"] for s in record["palette"]]
    try:
        picked = motif_mod.pick(img, hexes, body.x, body.y, tile=cell is not None)
    except motif_mod.MotifError as exc:
        status = 409 if exc.code == "no_palette" else 422
        raise ApiError(status, exc.code, str(exc)) from exc
    svg, _agree = motif_mod.vectorize(picked, hexes)
    mid = f"m{len(record['motifs']) + 1}"
    # 命中缓存会重置记录里的母题，文件名加随机后缀，免得覆盖已存进设计的图
    mask_url = storage.save(
        f"motifs/{an_id}/{mid}-{uuid.uuid4().hex[:8]}.png",
        engine.png(motif_mod.cutout(picked)),
    )
    item = {
        "id": mid,
        "bbox": [int(v) for v in picked.bbox],
        "mask": mask_url,
        "svg": svg,
    }
    record["motifs"].append(item)
    check_output("analysis", record)
    _save_record(request, record)
    return item
