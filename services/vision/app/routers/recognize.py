"""识纹与精选图离线缓存。解纹和识纹使用相同的图片坐标与框选方式。"""

import logging
import time
from contextlib import asynccontextmanager
from zipfile import BadZipFile

from fastapi import APIRouter, File, Form, Request, UploadFile

from ruamel.yaml.error import YAMLError

from ..core.cache import HIT_WARNING, ResultCache, make_key
from ..core.contracts import check_input, check_output
from ..core.errors import ApiError
from ..vision import recognition
from ..vision.imageio import ImageError, decode, full_roi, to_work
from .analyze import MAX_UPLOAD, _parse_json
from .kb import knowledge_base


INDEX_ERRORS = (OSError, ValueError, KeyError, TypeError, EOFError, BadZipFile)


@asynccontextmanager
async def lifespan(app):
    settings = app.state.settings
    folder = settings.var_dir / "refs"
    if settings.llm_vision_model and settings.llm_base_url and folder.is_dir():
        try:
            recognition.collection(folder, recognition.index_version(folder))
            recognition.encoder()
        except Exception as exc:  # 预热失败不能阻断健康检查、解纹和离线缓存。
            logging.getLogger("vision").warning("识纹预热未完成，仍可读取缓存：%s", exc)
    yield


router = APIRouter(tags=["recognize"], lifespan=lifespan)


def cache_params(folder, box, src, settings=None):
    """未配置模型时仅使用验收脚本为 CC0 精选图单独写入的离线结果。"""
    try:
        entries = knowledge_base()
        if not isinstance(entries, list):
            raise ValueError("知识条目未通过校验")
    except (YAMLError, OSError, ValueError) as exc:
        raise ApiError(503, "kb_invalid", "知识库未通过校验，暂时无法识纹") from exc
    options = recognition.taxonomy(entries)
    verified = {
        e["id"]
        for e in entries
        if e["verified"]["status"] == "verified"
        and any(c.strip() for c in e["citations"])
    }
    try:
        version = recognition.index_version(folder)
    except OSError as exc:
        raise ApiError(503, "index_invalid", "无法读取参考图索引或清单") from exc
    exclude = [src["id"]] if src else []
    configured = settings and settings.llm_vision_model and settings.llm_base_url
    return {
        "roi": box,
        "exclude": exclude,
        "index": version,
        "options": options,
        "verified": sorted(verified),
        "model": settings.llm_vision_model if configured else None,
        "provider": settings.llm_base_url if configured else None,
    }


@router.post("/api/recognize")
def recognize(
    request: Request,
    file: UploadFile = File(...),
    roi: str | None = Form(None),
    source: str | None = Form(None),
) -> dict:
    start = time.perf_counter()
    raw = file.file.read(MAX_UPLOAD + 1)
    if len(raw) > MAX_UPLOAD:
        raise ApiError(413, "too_large", "图片不能超过 25 MB")
    box = _parse_json(roi, "roi")
    src = _parse_json(source, "source")
    if src is not None:
        check_input("source", src)
    state = request.app.state
    folder = state.settings.var_dir / "refs"
    params = cache_params(folder, box, src, state.settings)
    options = params["options"]
    verified = set(params["verified"])
    version = params["index"]
    exclude = params["exclude"]
    key = make_key(raw, params, kind="recognize")
    cache = ResultCache(state.settings.var_dir, "recognize", state.storage)
    result = cache.get(key, contract="recognition")
    if result is not None:
        # 读取旧缓存时也不能让模型或过期快照授权显示知识卡。
        ids = [m["kb"] for m in result["motifs"]]
        allowed = [] if result["out_of_taxonomy"] else [k for k in ids if k in verified]
        if result["kb_cards"] == allowed and all(k in options for k in ids):
            result["rationale"] = recognition.visual_rationale(result["rationale"])
            result.setdefault("warnings", []).append(HIT_WARNING)
            result["timing_ms"] = round((time.perf_counter() - start) * 1000)
            return result
    try:
        img = decode(raw)
        work, _ = to_work(img, full_roi(img) if box is None else box)
    except ImageError as exc:
        raise ApiError(422, "bad_image", str(exc)) from exc
    state.llm.resolve("vision")
    try:
        similar = recognition.retrieve(work, folder, version, exclude)
    except RuntimeError as exc:
        raise ApiError(
            503, "encoder_unavailable", "视觉编码器推理失败，请稍后重试"
        ) from exc
    except INDEX_ERRORS as exc:
        raise ApiError(
            503, "index_invalid", "参考图索引或清单损坏，请重新构建"
        ) from exc
    result = recognition.recognize(work, state.llm, options, verified, similar)
    recognition.local_previews(similar, folder, state.storage)
    result["timing_ms"] = round((time.perf_counter() - start) * 1000)
    check_output("recognition", result)
    cache.put(key, result)
    return result
