"""识纹与精选图离线缓存。解纹和识纹使用相同的图片坐标与框选方式。"""

import hmac
import logging
import re
import time
from contextlib import asynccontextmanager
from dataclasses import replace
from zipfile import BadZipFile

from fastapi import APIRouter, FastAPI, File, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool

from ruamel.yaml.error import YAMLError

from ..core import upstream
from ..core.cache import HIT_WARNING, ResultCache, make_key
from ..core.contracts import check_input, check_output
from ..core.errors import ApiError, install_error_handlers
from ..core.llm import LlmClient
from ..core.settings import Settings, load_settings
from ..vision import recognition
from ..vision.imageio import WORK_LONG_SIDE, ImageError, decode, full_roi, to_work
from .analyze import MAX_UPLOAD, _parse_json
from .kb import knowledge_base


INDEX_ERRORS = (OSError, ValueError, KeyError, TypeError, EOFError, BadZipFile)


@asynccontextmanager
async def lifespan(app):
    settings = app.state.settings
    folder = settings.var_dir / "refs"
    if (
        not settings.recognize_upstream
        and settings.llm_vision_model
        and settings.llm_base_url
        and folder.is_dir()
    ):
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
    configured = (
        settings
        and not settings.recognize_upstream
        and settings.llm_vision_model
        and settings.llm_base_url
    )
    return {
        "roi": box,
        "exclude": exclude,
        "index": version,
        "options": options,
        "verified": sorted(verified),
        "model": settings.llm_vision_model if configured else None,
        "provider": settings.llm_base_url if configured else None,
    }


def _infer(work, state, params):
    state.llm.resolve("vision")
    try:
        similar = recognition.retrieve(
            work, state.settings.var_dir / "refs", params["index"], params["exclude"]
        )
    except RuntimeError as exc:
        raise ApiError(
            503, "encoder_unavailable", "视觉编码器推理失败，请稍后重试"
        ) from exc
    except INDEX_ERRORS as exc:
        raise ApiError(
            503, "index_invalid", "参考图索引或清单损坏，请重新构建"
        ) from exc
    return recognition.recognize(
        work, state.llm, params["options"], set(params["verified"]), similar
    )


def _cached(cache, key, params, start):
    result = cache.get(key, contract="recognition")
    if result is None:
        return None
    ids = [m["kb"] for m in result["motifs"]]
    allowed = (
        [] if result["out_of_taxonomy"] else [k for k in ids if k in params["verified"]]
    )
    if result["kb_cards"] != allowed or any(k not in params["options"] for k in ids):
        return None
    result["rationale"] = recognition.visual_rationale(result["rationale"])
    result.setdefault("warnings", []).append(HIT_WARNING)
    result["timing_ms"] = round((time.perf_counter() - start) * 1000)
    return result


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
    cache = ResultCache(state.settings.var_dir, "recognize", state.storage)
    remote = state.settings.recognize_upstream
    if remote:
        # 专用离线快照仅匹配相同的图、馆藏编号、选区、索引、分类和核验状态。
        if src and box:
            offline = _cached(
                cache, make_key(raw, params, kind="recognize"), params, start
            )
            if offline is not None:
                return offline
        params.update(upstream=remote, revision=state.settings.recognize_revision)
    key = make_key(raw, params, kind="recognize")
    result = _cached(cache, key, params, start)
    if result is not None:
        return result
    try:
        img = decode(raw)
        work, _ = to_work(img, full_roi(img) if box is None else box)
    except ImageError as exc:
        raise ApiError(422, "bad_image", str(exc)) from exc
    if remote:
        result = upstream.forward(work, params, state.settings, state.llm.budget)
    else:
        result = _infer(work, state, params)
    recognition.local_previews(result["similar"], folder, state.storage)
    result["timing_ms"] = round((time.perf_counter() - start) * 1000)
    check_output("recognition", result)
    cache.put(key, result)
    return result


def create_worker(settings: Settings | None = None) -> FastAPI:
    """仅在算力机运行。独立进程不发布模型代理、静态文件、设计或知识库接口。"""
    settings = settings or load_settings()
    if not upstream.valid_token(settings.recognize_token):
        raise ValueError("算力机必须配置 RECOGNIZE_TOKEN（不含空格的可打印 ASCII）")
    app = FastAPI(openapi_url=None, lifespan=lifespan)
    install_error_handlers(app)
    app.state.settings = replace(settings, recognize_upstream=None)
    app.state.llm = LlmClient(app.state.settings)
    expected = f"Bearer {settings.recognize_token}".encode()

    def infer_png(raw, exclude):
        try:
            work = decode(raw)
        except ImageError as exc:
            raise ApiError(422, "bad_image", str(exc)) from exc
        if max(work.shape[:2]) > WORK_LONG_SIDE:
            raise ApiError(413, "too_large", "工作图超出尺寸上限")
        params = cache_params(
            settings.var_dir / "refs", None, {"id": exclude} if exclude else None
        )
        params["verified"] = []
        return _infer(work, app.state, params)

    @app.post("/api/recognize")
    async def identify(request: Request):
        if not hmac.compare_digest(
            request.headers.get("Authorization", "").encode(), expected
        ):
            raise ApiError(401, "unauthorized", "识纹令牌无效")
        exclude = request.headers.get("X-Exclude-Source")
        if exclude is not None and not re.fullmatch(r"met:[0-9]{1,12}", exclude):
            raise ApiError(422, "invalid_input", "馆藏编号无效")
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > 8 * 1024 * 1024:
                raise ApiError(413, "too_large", "工作图超过 8 MB")
            raw.extend(chunk)
        if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ApiError(422, "bad_image", "仅支持 PNG 工作图")
        return await run_in_threadpool(infer_png, bytes(raw), exclude)

    return app
