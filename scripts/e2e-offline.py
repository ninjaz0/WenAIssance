"""在回环端口用生产构建及导入的五图包联排。模型关闭，设计只写临时数据库。"""

import argparse
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time

from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "apps/web/dist"
HOST = "127.0.0.1"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", help="用 bundle.py 导入的轻量包目录名")
    parser.add_argument("--rounds", type=int, choices=[1, 2], default=2)
    parser.add_argument(
        "--garment", action="store_true", help="另测服装样例与 SVG 导出"
    )
    args = parser.parse_args()
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,47}", args.name):
        parser.error("目录名无效")
    data = ROOT / "var/demo" / args.name
    if not (data / "files/curated/index.json").is_file():
        parser.error("请先导入五图包")
    if not (DIST / "index.html").is_file():
        parser.error("请先构建前端")
    # 在临时副本里上传合成带饰、写缓存和保存快照，不改导入的五图包。
    with TemporaryDirectory(dir=ROOT / "var") as tmp:
        target = Path(tmp)
        for name in ("analyses", "cache", "files", "refs"):
            shutil.copytree(data / name, target / name)
        for name in ("sources.jsonl", "snapshots.json"):
            shutil.copyfile(data / name, target / name)
        run(target, args)


def run(data, args):
    # 禁止读取部署配置，用随机访问码验收同一会话的复用。
    for key in (
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_VISION_MODEL",
        "LLM_TEXT_MODEL",
        "RECOGNIZE_UPSTREAM",
        "RECOGNIZE_TOKEN",
        "IMAGE_API_PROVIDER",
        "IMAGE_API_KEY",
        "IMAGE_API_MODEL",
        "PUBLIC_ORIGIN",
    ):
        os.environ[key] = ""
    os.environ.update(
        VAR_DIR=str(data), DAILY_BUDGET="0", ACCESS_CODE=secrets.token_hex(18)
    )
    sys.path.insert(0, str(ROOT / "services/vision"))
    from app.main import app
    from app.routers import designs

    app.mount("/assets", StaticFiles(directory=DIST / "assets"))

    @app.get("/{path:path}")
    def frontend(path: str):
        if path.split("/")[0] in {"api", "files"}:
            return designs.error(404, "NOT_FOUND", "未找到资源")
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-store"})

    with socket.socket() as sock:
        designs.DATABASE = data / "snapshots.sqlite3"
        sock.bind((HOST, 0))
        origin = f"http://{HOST}:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
        thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(200):
                if server.started:
                    break
                if not thread.is_alive():
                    raise RuntimeError("本机验收服务未启动")
                time.sleep(0.05)
            else:
                raise TimeoutError("本机验收服务启动超时")
            if args.garment:
                subprocess.run(
                    ["node", "scripts/e2e-garment.mjs", origin], cwd=ROOT, check=True
                )
            subprocess.run(
                ["node", "scripts/e2e-flow.mjs", origin, str(args.rounds)],
                cwd=ROOT,
                check=True,
            )
        finally:
            server.should_exit = True
            thread.join(timeout=10)


if __name__ == "__main__":
    main()
