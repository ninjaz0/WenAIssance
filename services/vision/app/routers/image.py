"""F12 可选效果图：只读已选花回，不接受上传、外部链接或客户端提示词。"""

import base64
import json
import uuid
from datetime import UTC, datetime
from typing import Annotated, Literal

import cv2
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from starlette.concurrency import run_in_threadpool

from ..core.errors import ApiError
from ..core.image import MAX_PNG, configured_model, edit_cell, read_png
from ..vision.analyze import png
from ..vision.image_edit import average, has_face, pixel_group
from .analyze import _require_record

router = APIRouter(tags=["image"])
AnalysisId = Annotated[str, Field(pattern=r"^an_[A-Za-z0-9]{1,64}$")]


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analysis_id: AnalysisId
    mode: Literal["cleanup", "fabric"]
    consent: StrictBool
    model: str


def _selection(request: Request, analysis_id: str):
    # 和切换候选、点选母题共用已通过 analysis 契约校验的记录。
    record = _require_record(request, analysis_id)
    try:
        return record, pixel_group(record)
    except ValueError as exc:
        raise ApiError(409, "unsupported_symmetry", str(exc)) from exc


@router.get("/api/image/options/{analysis_id}")
def options(request: Request, response: Response, analysis_id: AnalysisId) -> dict:
    """仅在用户展开选项时检查配置与对称群，不发起上游请求。"""
    response.headers["Cache-Control"] = "no-store"
    model = configured_model(request.app.state.settings)
    record, _ = _selection(request, analysis_id)
    return {"model": model, "group": record["symmetry"]["group"]}


def _prepare(request: Request, analysis_id: str):
    record, group = _selection(request, analysis_id)
    cell = record["cell"]
    size = cell["width"], cell["height"]
    index = record["chosen"]
    suffix = f"-{index}" if index else ""
    relative = f"cells/{analysis_id}{suffix}.png"
    storage = request.app.state.storage
    try:
        if cell["image"] != storage.url_for(relative):
            raise ValueError
        with storage.path_for(relative).open("rb") as f:
            tile = read_png(f.read(MAX_PNG + 1))
        if tile.shape[:2] != size[::-1]:
            raise ValueError
    except (OSError, ValueError) as exc:
        raise ApiError(410, "gone", "循环单元缺失或损坏，请重新解纹") from exc
    try:
        if has_face(tile):
            raise ApiError(
                422, "face_detected", "循环单元中可能有人脸，请避开人像重新框选"
            )
    except cv2.error as exc:
        raise ApiError(
            503, "face_check_failed", "人脸筛查暂不可用，未发送图片"
        ) from exc
    # 仅重编码花回像素，即使原文件带有元数据也不发送。
    return png(tile), size, group, record["symmetry"]["group"]


def _export(image, size, elements, group, body):
    """自包含 SVG。图层保持原始花回尺寸，角标独占底边，元数据随文件下载。"""
    tile = average(image, size, elements)
    encoded = base64.b64encode(png(tile)).decode("ascii")
    uid = uuid.uuid4().hex
    # model 经过服务端白名单校验，mode 和 group 均来自固定枚举。
    metadata = json.dumps(
        {
            "AIGC": {
                "Label": "1",
                "ContentProducer": "WenAIssance",
                "ProduceID": uid,
                "ReservedCode1": "",
                "ContentPropagator": "WenAIssance",
                "PropagateID": uid,
                "ReservedCode2": "",
            },
            "label": "AI 生成 · AI 辅助设计",
            "model": body.model,
            "mode": body.mode,
            "group": group,
            "at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
        ensure_ascii=False,
    )
    w, h = size
    # 在极小花回上也让独立打开的文件具备可读字号。
    width = max(320, w)
    height = round(width * (h / w + 0.09))
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
 width="{width}" height="{height}" viewBox="0 0 {w} {h + w * 0.09}">
<title>AI 生成 · {body.model}</title>
<metadata>{metadata}</metadata>
<image id="cell" width="{w}" height="{h}" xlink:href="data:image/png;base64,{encoded}"/>
<g id="ai-label" transform="translate(0 {h}) scale({w / 1000})">
<rect width="1000" height="90" fill="white"/>
<text x="975" y="64" text-anchor="end" font-size="54" font-family="sans-serif">AI 辅助设计</text>
</g></svg>"""
    return {
        "model": body.model,
        "mode": body.mode,
        "group": group,
        "image": "data:image/svg+xml;base64,"
        + base64.b64encode(svg.encode()).decode("ascii"),
    }


@router.post("/api/image/edit")
async def edit(request: Request, response: Response, body: Edit) -> dict:
    response.headers["Cache-Control"] = "no-store"
    if not body.consent:
        raise ApiError(422, "consent_required", "请明确同意发送当前循环单元")
    if configured_model(request.app.state.settings) != body.model:
        raise ApiError(409, "model_changed", "模型配置已更改，请重新展开选项并确认")
    cell, size, group, name = await run_in_threadpool(
        _prepare, request, body.analysis_id
    )
    image = await edit_cell(request.app.state.llm, cell, body.mode)
    return await run_in_threadpool(_export, image, size, group, name, body)
