"""仅挂载 C 组接口。正式视觉服务可用后由 A 的应用接管路由。"""

import os
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from services.vision.app.routers import designs, kb

DIST = Path(__file__).resolve().parents[1] / "apps/web/dist"
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(designs.router)
app.include_router(kb.router)


def admit_save(now: datetime, per_minute: int, per_day: int) -> bool:
    """本机单实例的全局写入上限，按北京时间自然日重置。"""
    db_path = designs.DATABASE
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(db_path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS save_limits (window TEXT PRIMARY KEY, used INTEGER NOT NULL)"
        )
        day = now.strftime("%Y%m%d")
        minute = now.strftime("%Y%m%d%H%M")
        db.execute("DELETE FROM save_limits WHERE window NOT IN (?,?)", (day, minute))
        counts = dict(db.execute("SELECT window,used FROM save_limits"))
        if counts.get(day, 0) >= per_day or counts.get(minute, 0) >= per_minute:
            return False
        db.executemany(
            "INSERT INTO save_limits VALUES (?,1) ON CONFLICT(window) DO UPDATE SET used=used+1",
            [(day,), (minute,)],
        )
    return True


@app.middleware("http")
async def local_access(request: Request, call_next):
    if request.method == "POST" and request.url.path.rstrip("/") == "/api/designs":
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            return designs.error(415, "JSON_REQUIRED", "需要 JSON 请求")
        code = os.getenv("ACCESS_CODE", "")
        if code and not secrets.compare_digest(
            code.encode(), request.headers.get("X-Access-Code", "").encode()
        ):
            return designs.error(403, "ACCESS_CODE", "请检查访问码")
        if not admit_save(
            datetime.now(timezone(timedelta(hours=8))),
            int(os.getenv("SAVES_PER_MINUTE", "60")),
            int(os.getenv("SAVES_PER_DAY", "500")),
        ):
            return designs.error(429, "SAVE_LIMIT", "保存请求达到上限，请稍后再试")
    return await call_next(request)


def mount_built_frontend():
    index = DIST / "index.html"
    if not index.is_file():
        raise RuntimeError("请先构建 apps/web")
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def frontend(path: str):
        if path.split("/")[0] in {"api", "files"}:
            return designs.error(404, "NOT_FOUND", "此演示未提供该资源")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
