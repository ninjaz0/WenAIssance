"""设计快照。仅将用户明确选择分享的设计作为不可变记录写入本地库。"""

import json
import os
import re
from io import BytesIO
import secrets
import sqlite3
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[4]
DATABASE = ROOT / "var" / "designs.sqlite3"
router = APIRouter()


@lru_cache
def validator(name: str) -> Draft202012Validator:
    files = {
        path.name: json.loads(path.read_text("utf-8"))
        for path in (ROOT / "contracts").glob("*.schema.json")
    }
    registry = Registry().with_resources(
        (schema["$id"], DRAFT202012.create_resource(schema))
        for schema in files.values()
    )
    return Draft202012Validator(
        files[f"{name}.schema.json"], registry=registry, format_checker=FormatChecker()
    )


def error(status: int, code: str, message: str):
    return JSONResponse(
        {"error": {"code": code, "message": message}}, status_code=status
    )


def valid_design(record: dict) -> bool:
    if not validator("design").is_valid(record):
        return False
    outfit = record["outfit"]
    if outfit is None:
        return True
    slots = outfit["patterns"]
    return all(key in record["wenpus"] for key in slots.values()) and all(
        region["slot"] in slots for region in outfit["assign"].values()
    )


def upgrade_legacy(record):
    """读取 12/17 契约收口前保存的快照：当时 source.analysis 和 recognition 接受任意对象。

    把不符合解纹、识纹契约的这两项置为 None，其余原样保留；只有整份设计因此合规时才采用，
    否则返回原值。与 contracts/index.ts 的 upgradeLegacyDesign 一致，只用于读取。
    """
    if not isinstance(record, dict) or valid_design(record):
        return record
    upgraded = dict(record)
    source = upgraded.get("source")
    if (
        isinstance(source, dict)
        and source.get("analysis") is not None
        and not validator("analysis").is_valid(source["analysis"])
    ):
        upgraded["source"] = {**source, "analysis": None}
    recognition = upgraded.get("recognition")
    if recognition is not None and not validator("recognition").is_valid(recognition):
        upgraded["recognition"] = None
    return upgraded if valid_design(upgraded) else record


def connect() -> sqlite3.Connection:
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DATABASE)
    db.execute(
        "CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, content TEXT NOT NULL)"
    )
    return db


@router.post("/api/designs")
async def save_design(request: Request):
    # 共享 core 负责访问码，独立预览的访问策略见 scripts/e2e-preview.py。
    limit = 2 * 1024 * 1024
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            return error(413, "DESIGN_SIZE", "请将设计记录控制在 2 MiB 以内")
        body.extend(chunk)
    try:
        record = json.loads(body)
        if not valid_design(record):
            return error(422, "DESIGN_INVALID", "设计格式或纹谱引用不正确")
        share_id = "ds_" + secrets.token_urlsafe(24)
        record["id"] = share_id
        content = json.dumps(record, ensure_ascii=False, allow_nan=False)
        content.encode("utf-8")
    except (ValueError, RecursionError):
        return error(422, "DESIGN_INVALID", "无法读取设计数据")
    with closing(connect()) as db, db:
        db.execute("INSERT INTO snapshots VALUES (?,?)", (share_id, content))
    return {"id": share_id, "share_url": f"/s/{share_id}"}


@router.get("/api/designs/{design_id}")
def get_design(design_id: str):
    if not DATABASE.is_file():
        return error(404, "DESIGN_MISSING", "找不到这份设计")
    with closing(connect()) as db:
        result = db.execute(
            "SELECT content FROM snapshots WHERE id=?", (design_id,)
        ).fetchone()
    if result is None:
        return error(404, "DESIGN_MISSING", "找不到这份设计")
    record = upgrade_legacy(json.loads(result[0]))
    if not valid_design(record):
        return error(409, "DESIGN_VERSION", "此设计与当前版本不兼容")
    return JSONResponse(record, headers={"Cache-Control": "no-store"})


@router.get("/api/designs/{design_id}/qr.png")
def share_qr(design_id: str, origin: str):
    """限制为已配置的站点或本机预览，避免将分享接口用作任意网址生成器。"""
    public = os.getenv("PUBLIC_ORIGIN", "").rstrip("/")
    local = re.fullmatch(r"http://(127[.]0[.]0[.]1|localhost)(:[0-9]{1,5})?", origin)
    if not local and (not public.startswith("https://") or public != origin):
        return error(400, "SHARE_ORIGIN", "请配置与前端一致的 PUBLIC_ORIGIN")
    if not re.fullmatch(r"ds_[A-Za-z0-9_-]{32}", design_id):
        return error(404, "DESIGN_MISSING", "找不到这份设计")
    result = get_design(design_id)
    if result.status_code != 200:
        return result
    try:
        import segno
    except ImportError:
        return error(503, "QR_MISSING", "服务未启用二维码，请使用分享链接")
    image = BytesIO()
    segno.make_qr(f"{origin}/s/{design_id}", error="m").save(
        image, kind="png", scale=8, border=4
    )
    return Response(
        image.getvalue(), media_type="image/png", headers={"Cache-Control": "no-store"}
    )
