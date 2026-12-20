"""解纹接口：POST /api/analyze、/api/analyze/{id}/choose 和 /api/analyze/{id}/motif。"""

import json
import math
import threading
import time
import uuid
from typing import Annotated

import cv2
from fastapi import APIRouter, File, Form, Request, UploadFile
from pydantic import BaseModel, Field

from ..core.cache import HIT_WARNING, ResultCache, make_key
from ..core.contracts import check_input, check_output, contract_errors
from ..core.errors import ApiError
from ..vision import analyze as engine
from ..vision import motif as motif_mod
from ..vision.imageio import ImageError, decode, full_roi, to_work

router = APIRouter(tags=["analyze"])

MAX_UPLOAD = 25 * 1024 * 1024
_record_lock = threading.RLock()
_choose_lock = threading.Lock()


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


def _read_record(request: Request, an_id: str) -> dict | None:
    path = _record_path(request, an_id)
    try:
        with _record_lock:
            raw = path.read_text("utf-8")
        saved = json.loads(raw)
    except (FileNotFoundError, ValueError):
        return None
    if contract_errors("analysis", saved) or saved["id"] != an_id:
        return None
    return saved


def _require_record(request: Request, an_id: str) -> dict:
    record = _read_record(request, an_id)
    if record is None:
        raise ApiError(404, "not_found", "没有这个解纹结果，请重新解纹")
    return record


def _save_record(request: Request, analysis: dict) -> None:
    path = _record_path(request, analysis["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_text(
            json.dumps(analysis, ensure_ascii=False), encoding="utf-8", newline="\n"
        )
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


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
    whole_image = roi_obj is None
    cache = ResultCache(
        request.app.state.settings.var_dir, "analyze", request.app.state.storage
    )
    cache_key = make_key(data, {"roi": roi_obj, "px_per_mm": px_per_mm, "source": src})
    if (hit := cache.get(cache_key, contract="analysis")) is not None:
        return _from_cache(request, hit, started)
    try:
        img = decode(data)
        if whole_image:  # 只有不传、空串或 null 才算整张图；{} 之类按框选校验
            roi_obj = full_roi(img)
        work, scale = to_work(img, roi_obj)
    except ImageError as exc:
        raise ApiError(422, "bad_image", str(exc)) from exc

    storage = request.app.state.storage
    key = uuid.uuid4().hex[:12]
    an_id, img_id = f"an_{key}", f"img_{key}"
    # 后续切换候选和点选母题只需工作图，不保留原始上传文件。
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
        image_size=(int(img.shape[1]), int(img.shape[0])),
        background=whole_image,
    )
    check_output("analysis", result)
    _save_record(request, result)
    cache.put(cache_key, result)
    return result


def _from_cache(request: Request, hit: dict, started: float) -> dict:
    """返回第一次的默认候选，保留已有点选，缺失或损坏的记录从缓存恢复。"""
    with _record_lock:
        if _read_record(request, hit["id"]) is None:
            _save_record(request, hit)
    hit["timing_ms"] = int((time.perf_counter() - started) * 1000)
    hit["warnings"] = [*hit["warnings"], HIT_WARNING]
    check_output("analysis", hit)
    return hit


class Choose(BaseModel):
    index: int


@router.post("/api/analyze/{an_id}/choose")
def choose(request: Request, an_id: str, body: Choose) -> dict:
    started = time.perf_counter()
    prev = _require_record(request, an_id)
    if not prev["lattices"]:
        raise ApiError(409, "no_lattice", "这张图没有晶格候选可切换")
    if not 0 <= body.index < len(prev["lattices"]):
        raise ApiError(
            422, "invalid_input", f"index 只能是 0 到 {len(prev['lattices']) - 1}"
        )
    # 同时首次打开同一候选时，避免重复写入同一组循环单元图和证据图。
    with _choose_lock:
        return _choose_candidate(request, prev, body.index, started)


def _choose_candidate(request: Request, prev: dict, index: int, started: float) -> dict:
    storage = request.app.state.storage
    # 每个候选有独立的解纹编号。另一标签页仍按自己打开的循环单元及色卡点选。
    base_id = "an_" + prev["image"]["id"].removeprefix("img_")
    target_id = f"{base_id}v{index}" if index else base_id
    target_work = f"work/{target_id}.png"
    saved = _read_record(request, target_id)
    if (
        saved
        and saved["chosen"] == index
        and saved["cell"]
        and storage.path_for(target_work).is_file()
        and all(
            storage.path_for(saved["cell"][key].removeprefix("/files/")).is_file()
            for key in ("image", "evidence")
        )
        and all(
            storage.path_for(motif["href"].removeprefix("/files/")).is_file()
            for motif in saved["wenpu_draft"]["motifs"].values()
            if motif["kind"] == "raster"
        )
    ):
        saved["motifs"] = []
        saved["timing_ms"] = int((time.perf_counter() - started) * 1000)
        check_output("analysis", saved)
        return saved
    work_path = storage.path_for(f"work/{base_id}.png")
    work = cv2.imread(str(work_path), cv2.IMREAD_COLOR)
    if work is None:
        raise ApiError(410, "gone", "工作图已被清理，请重新上传")
    try:
        result = _run_choose(
            work,
            target_id,
            prev,
            storage,
            storage.url_for(target_work),
            index,
            started,
        )
    except ValueError as exc:  # 该候选切不出合理的花回
        raise ApiError(422, "bad_lattice", str(exc)) from exc
    check_output("analysis", result)
    with _record_lock:
        if not storage.path_for(target_work).exists():
            storage.save(target_work, work_path.read_bytes())
        current = _read_record(request, target_id)
        if not current or current["chosen"] != index or not current["cell"]:
            _save_record(request, result)
    return result


def _run_choose(work, an_id, prev, storage, work_url, index, started) -> dict:
    result = engine.run(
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
        background=engine.used_background(prev),
    )
    if engine.MULTISCALE_WARNING in prev["warnings"]:
        result["warnings"].append(engine.MULTISCALE_WARNING)
    return result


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
    record = _require_record(request, an_id)
    storage = request.app.state.storage
    cell = record["cell"]
    relative = cell["image"].removeprefix("/files/") if cell else f"work/{an_id}.png"
    img = cv2.imread(str(storage.path_for(relative)), cv2.IMREAD_COLOR)
    if img is None:
        raise ApiError(410, "gone", "循环单元图已被清理，请重新解纹")
    hexes = [s["hex"] for s in record["palette"]]
    try:
        picked = motif_mod.pick(
            img,
            hexes,
            body.x,
            body.y,
            tile=cell is not None,
            band=record["composition"] == "frieze",
        )
    except motif_mod.MotifError as exc:
        status = 409 if exc.code == "no_palette" else 422
        raise ApiError(status, exc.code, str(exc)) from exc
    svg, _agree = motif_mod.vectorize(picked, hexes)
    # 编号与列表长度无关，并发点选也不会共用纹谱中的母题键。
    mid = f"m{uuid.uuid4().int}"
    stem = f"motifs/{an_id}/{mid}"
    mask_url = storage.save(f"{stem}-mask.png", engine.png(motif_mod.cutout(picked)))
    # 同尺寸、同透明度的底色剪影，供客户端退回位图时遮盖原位。
    storage.save(f"{stem}-cover.png", engine.png(motif_mod.cutout(picked, hexes[0])))
    item = {
        "id": mid,
        "bbox": [int(v) for v in picked.bbox],
        "mask": mask_url,
        "svg": svg,
    }
    with _record_lock:
        record = _require_record(request, an_id)
        record["motifs"].append(item)
        check_output("analysis", record)
        _save_record(request, record)
    return item
