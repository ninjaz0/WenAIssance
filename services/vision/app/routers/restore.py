"""POST /api/restore。复原结果仅返回当前请求，不新增静态文件、缓存或设计记录。"""

import base64
import binascii
import struct

import cv2
import numpy as np
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from ..core.errors import ApiError
from ..vision.drawings import render
from ..vision.restore import restore
from .analyze import _require_record

router = APIRouter(tags=["restore"])


class RestoreRequest(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    analysis_id: str = Field(pattern=r"^an_[A-Za-z0-9]{1,64}$")
    chosen: int = Field(ge=0, le=2)
    # 最长边 1400，每像素 1 位，按行连续打包，高位在前。
    mask: str = Field(min_length=1, max_length=326668)


def _damage(data: str, width: int, height: int) -> np.ndarray:
    try:
        raw = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error):
        raise ApiError(422, "bad_mask", "破损掩膜编码无效") from None
    size = width * height
    if len(raw) != (size + 7) // 8:
        raise ApiError(422, "bad_mask", "破损掩膜与工作图尺寸不符")
    bits = np.unpackbits(np.frombuffer(raw, np.uint8))
    if bits[size:].any():
        raise ApiError(422, "bad_mask", "破损掩膜超出工作图范围")
    if not bits.any():
        raise ApiError(422, "empty_mask", "请先在工作图上涂抹破损处")
    return bits[:size].reshape(height, width).astype(bool)


def _work(request: Request, an_id: str, width: int, height: int) -> np.ndarray:
    storage = request.app.state.storage
    # 只取服务端为此候选生成的 PNG，忽略记录中的图片地址和来源链接。
    expected = storage.files_dir.resolve() / "work" / f"{an_id}.png"
    try:
        path = storage.path_for(f"work/{an_id}.png")
        if path != expected or not path.is_file():
            raise ValueError
        with path.open("rb") as file:
            data = file.read(8 * 1024 * 1024 + 1)
        header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + struct.pack(
            ">II", width, height
        )
        if len(data) > 8 * 1024 * 1024 or not data.startswith(header):
            raise ValueError
        work = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if work is None or work.shape[:2] != (height, width):
            raise ValueError
        return work
    except (OSError, ValueError, ApiError, cv2.error):
        raise ApiError(410, "gone", "工作图已清理或损坏，请重新解纹") from None


@router.post("/api/restore")
def restore_fragment(
    request: Request, response: Response, body: RestoreRequest
) -> dict:
    response.headers["Cache-Control"] = "no-store"
    root = request.app.state.settings.var_dir.resolve()
    path = root / "analyses" / f"{body.analysis_id}.json"
    if path.resolve() != path:
        raise ApiError(404, "not_found", "没有这个解纹结果，请重新解纹")
    record = _require_record(request, body.analysis_id)
    if record["composition"] != "wallpaper" or not record["cell"]:
        raise ApiError(409, "no_lattice", "残片复原需要四方连续的晶格候选")
    if body.chosen != record["chosen"]:
        raise ApiError(409, "stale_candidate", "候选已变更，请重新选择后涂抹")
    width, height = record["image"]["width"], record["image"]["height"]
    damage = _damage(body.mask, width, height)
    work = _work(request, body.analysis_id, width, height)
    try:
        cell, evidence = restore(record, work, damage)
    except (ValueError, OverflowError, cv2.error):
        raise ApiError(
            422, "bad_lattice", "无法复原此花回，请换一个候选或重新框选"
        ) from None
    return render(cell, evidence)
