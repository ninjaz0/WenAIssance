"""用导入的五图包、本机 llama-server 与真实文本模型联排。全程只访问回环端口。"""

import argparse
from contextlib import contextmanager
import hashlib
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
from unittest.mock import patch

from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "apps/web/dist"
HOST = "127.0.0.1"
MODEL = "qwen3-vl-2b"
WEIGHTS = ROOT / "var/models" / MODEL / "Qwen3VL-2B-Instruct-Q4_K_M.gguf"


def clean_environment():
    # 仅转交系统路径与浏览器所需的环境，模型口令与应用访问码分开生成。
    return {
        k: os.environ[k]
        for k in (
            "PATH",
            "HOME",
            "TMP",
            "TEMP",
            "TMPDIR",
            "SYSTEMROOT",
            "SYSTEMDRIVE",
            "USERPROFILE",
            "LOCALAPPDATA",
            "APPDATA",
            "PROGRAMFILES",
            "PROGRAMFILES(X86)",
            "LANG",
            "LC_ALL",
            "XDG_RUNTIME_DIR",
            "LD_LIBRARY_PATH",
        )
        if k in os.environ
    }


@contextmanager
def local_model(binary, weights):
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    url = f"http://{HOST}:{port}/v1"
    token = secrets.token_hex(24)
    proc = subprocess.Popen(
        [
            binary,
            "--host",
            HOST,
            "--port",
            str(port),
            "--offline",
            "--no-webui",
            "--model",
            weights,
            "--alias",
            MODEL,
            "--parallel",
            "1",
            "--ctx-size",
            "16384",
            "--temp",
            "0",
            "--seed",
            "20261217",
            "--n-predict",
            "256",
            "--log-disable",
        ],
        env={**clean_environment(), "LLAMA_API_KEY": token},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        with httpx.Client(timeout=2, trust_env=False) as client:
            deadline = time.monotonic() + 90
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    raise RuntimeError(
                        "llama-server 退出，请核对本机版本、权重与可用内存"
                    )
                try:
                    response = client.get(
                        url + "/models", headers={"Authorization": f"Bearer {token}"}
                    )
                    if response.status_code == 200:
                        if not any(m["id"] == MODEL for m in response.json()["data"]):
                            raise RuntimeError("模型名称不符")
                        if client.get(url + "/models").status_code != 401:
                            raise RuntimeError("模型服务未启用身份验证")
                        break
                except httpx.TransportError:
                    pass
                time.sleep(0.25)
            else:
                raise TimeoutError("本机模型加载超时")
        yield url, token
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


@contextmanager
def application(data, upstream, *, natural=False):
    sys.path.insert(0, str(ROOT / "services/vision"))
    from app.core import settings

    url, token = upstream
    code = secrets.token_hex(18)
    config = settings.Settings(
        llm_base_url=url,
        llm_api_key=token,
        llm_text_model=MODEL,
        access_code=code,
        daily_budget=16 if natural else 12,
        var_dir=data,
        llm_timeout=90,
    )
    # main 导入时自动构建应用。只替换配置入口以避免加载根目录 .env。
    with patch.object(settings, "load_settings", lambda: config):
        from app.main import app
    from app.routers import designs

    os.environ.pop("PUBLIC_ORIGIN", None)
    designs.DATABASE = data / "snapshots.sqlite3"
    app.mount("/assets", StaticFiles(directory=DIST / "assets"))

    @app.get("/{path:path}")
    def frontend(path: str):
        if path.split("/")[0] in {"api", "files"}:
            return designs.error(404, "NOT_FOUND", "未找到资源")
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-store"})

    with socket.socket() as sock:
        sock.bind((HOST, 0))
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
            yield f"http://{HOST}:{sock.getsockname()[1]}", code
        finally:
            server.should_exit = True
            thread.join(timeout=10)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", help="用 bundle.py 导入的轻量包目录名")
    parser.add_argument(
        "--server",
        type=Path,
        default=shutil.which("llama-server"),
        help="本机 llama-server 可执行文件",
    )
    parser.add_argument(
        "--model", type=Path, default=WEIGHTS, help="本机 Qwen3-VL-2B 文本权重"
    )
    parser.add_argument(
        "--natural", action="store_true", help="独立验证四条日常改纹指令"
    )
    args = parser.parse_args()
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,47}", args.name):
        parser.error("目录名无效")
    bundle = ROOT / "var/demo" / args.name
    if not (bundle / "files/curated/index.json").is_file():
        parser.error("请先导入五图包")
    if not (DIST / "index.html").is_file():
        parser.error("请先构建前端")
    if not args.server or not args.server.is_file() or not args.model.is_file():
        parser.error("请指定本机 llama-server 与模型权重")

    # 与 eval/e3/bundle.py 中的 E1 权重一致，防止仅凭别名把别的模型记为 Qwen。
    with args.model.open("rb") as file:
        if (
            hashlib.file_digest(file, "sha256").hexdigest()
            != "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae"
        ):
            parser.error("本机权重与五图包指定的 Qwen3-VL-2B 版本不符")

    with TemporaryDirectory(dir=ROOT / "var") as tmp:
        data = Path(tmp)
        for name in ("analyses", "cache", "files", "refs"):
            shutil.copytree(bundle / name, data / name)
        for name in ("sources.jsonl", "snapshots.json"):
            shutil.copyfile(bundle / name, data / name)
        with local_model(args.server.resolve(), args.model.resolve()) as upstream:
            with application(data, upstream, natural=args.natural) as (origin, code):
                node = {
                    **clean_environment(),
                    "E2E_CHAT_CODE": code,
                    "NODE_PATH": os.getenv("NODE_PATH")
                    or str(ROOT / "var/browser/node_modules"),
                }
                for key in ("E2E_BROWSER", "PLAYWRIGHT_BROWSERS_PATH"):
                    if key in os.environ:
                        node[key] = os.environ[key]
                command = ["node", "scripts/e2e-chat.mjs", origin, MODEL]
                if args.natural:
                    command.append("--natural")
                subprocess.run(
                    command,
                    cwd=ROOT,
                    check=True,
                    env=node,
                )


if __name__ == "__main__":
    main()
