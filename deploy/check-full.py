"""用构建白名单、临时库和回环 HTTP 验证完整站点，不读取现有设计库或模型配置。"""

import argparse
import asyncio
import json
import os
import re
import secrets
import shutil
import socket
import sqlite3
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch

import cv2
import httpx
import numpy as np
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://wen.example.invalid"


def stage(target):
    # 与 Dockerfile 共享文件白名单，避免漏打资源仍能从本地源码目录取到。
    ignore = (ROOT / "deploy/full.Dockerfile.dockerignore").read_text("utf-8")
    for line in ignore.splitlines():
        if not line.startswith("!"):
            continue
        files = [p for p in ROOT.glob(line[1:]) if p.is_file()]
        if not files:
            raise FileNotFoundError(f"缺少构建输入 {line[1:]}")
        for source in files:
            dest = target / source.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)
    sys.path[:0] = [
        str(target),
        str(target / "services/vision"),
        str(target / "eval/e3"),
    ]


@contextmanager
def serve():
    config = uvicorn.Config(
        "deploy.full:create_app",
        factory=True,
        access_log=False,
        proxy_headers=False,
        log_level="warning",
    )
    server = uvicorn.Server(config)
    with socket.create_server(("127.0.0.1", 0)) as sock:
        worker = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 20
            while not server.started:
                if not worker.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("本机完整服务启动失败")
                time.sleep(0.05)
            with httpx.Client(
                base_url=f"http://127.0.0.1:{sock.getsockname()[1]}",
                trust_env=False,
                timeout=60,
            ) as client:
                yield client
        finally:
            server.should_exit = True
            worker.join(15)
            if worker.is_alive():
                raise RuntimeError("本机服务未正常退出")


def check_public(client):
    page = client.get("/").raise_for_status()
    assert page.headers["cache-control"] == "no-cache"
    assert client.get("/garment/demo").content == page.content
    assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', page.text)
    assert assets and all(client.get(path).status_code == 200 for path in assets)
    for path in ("/assets/missing.js", "/files/uploads/private.png", "/api/missing"):
        assert client.get(path).status_code == 404
    health = client.get("/api/health").raise_for_status().json()
    assert health["ok"] and health["access_code"]
    assert {"designs", "analyze", "recognize", "kb", "llm"} <= set(health["routers"])
    assert client.get("/api/kb").raise_for_status().json()
    print("生产页面、深链接、静态资源、路由、知识库和上传目录隔离通过")


def check_design(client):
    assert (
        client.post("/api/designs", headers={"X-Access-Code": "wrong"}).status_code
        == 401
    )
    client.headers["X-Access-Code"] = os.environ["ACCESS_CODE"]
    assert (
        client.post("/api/designs", content=b"x" * (2 * 1024**2 + 1)).status_code == 413
    )
    design = json.loads((ROOT / "contracts/fixtures/design/demo.json").read_bytes())
    saved = client.post("/api/designs", json=design).raise_for_status().json()
    key = saved["id"]
    assert client.get(saved["share_url"]).content == client.get("/").content
    api = f"/api/designs/{key}"
    assert client.get(api).json() == {**design, "id": key}
    qr = client.get(api + "/qr.png", params={"origin": ORIGIN}).raise_for_status()
    pixels = cv2.imdecode(np.frombuffer(qr.content, np.uint8), cv2.IMREAD_GRAYSCALE)
    # 某些随机编号生成的码点会让默认定位器漏检。已有内容时必须原样核对。
    decoded = cv2.QRCodeDetector().detectAndDecode(pixels)[0]
    if not decoded:
        decoded = cv2.QRCodeDetectorAruco().detectAndDecode(pixels)[0]
    assert decoded == ORIGIN + saved["share_url"], "二维码内容与保存结果不一致"
    assert (
        client.get(
            api + "/qr.png", params={"origin": "https://other.invalid"}
        ).status_code
        == 400
    )
    print("401、413、授权保存、只读回读、二维码内容和来源约束通过")
    return api


def check_rate(client, *, gateway=False):
    for i in range(60):
        headers = {"X-Forwarded-For": f"192.0.2.{i}"}
        if gateway:
            headers["X-Wen-Peer"] = f"192.0.2.{i}"
        response = client.post("/api/designs", headers=headers)
        assert response.status_code == 401
    response = client.post("/api/designs")
    assert (
        response.status_code == 429
        and response.json()["error"]["code"] == "rate_limited"
    )
    assert 0 < int(response.headers["retry-after"]) <= 60
    assert client.get("/api/health").status_code == 200
    print("同一 IP 第 61 次写请求返回 429 和 Retry-After，健康检查仍可用")


def check(target, args):
    stage(target)
    from app.core.errors import ApiError
    from app.core.image import edit_cell
    from deploy import full, snapshots

    assert full.ROOT == target
    for invalid in (
        {"ACCESS_CODE": ""},
        {"DAILY_BUDGET": "-1"},
        {"PUBLIC_ORIGIN": "http://example.invalid"},
        {"PUBLIC_ORIGIN": "https://example.invalid/path"},
        {"PUBLIC_ORIGIN": "https://.."},
        {"LLM_API_KEY": os.environ["ACCESS_CODE"]},
        {"IMAGE_API_PROVIDER": "openai"},
        {"IMAGE_API_PROVIDER": "openai", "IMAGE_API_KEY": os.environ["ACCESS_CODE"]},
        {
            "IMAGE_API_KEY": "test",
            "IMAGE_API_PROVIDER": "openai",
            "IMAGE_API_MODEL": "invalid",
        },
        {"LLM_BASE_URL": "http://example.invalid/v1", "LLM_TEXT_MODEL": "test"},
        {"RECOGNIZE_TOKEN": os.environ["ACCESS_CODE"]},
        {"DEMO_NAME": "missing"},
    ):
        with patch.dict(os.environ, invalid):
            try:
                full.create_app()
            except ValueError:
                pass
            else:
                raise AssertionError(f"未拦截错误配置 {list(invalid)}")

    with patch.dict(
        os.environ, IMAGE_API_PROVIDER="openai", IMAGE_API_KEY=secrets.token_hex()
    ):
        # 模型配置完整时，零额度也必须在创建客户端之前拦下图像编辑。
        api = full.vision()
        assert api.state.settings.image_api_provider == "openai"
        assert api.state.llm.budget is not None
        with patch("httpx.AsyncClient", side_effect=AssertionError("不应连接图片服务")):
            try:
                asyncio.run(edit_cell(api.state.llm, b"", "cleanup"))
            except ApiError as exc:
                assert exc.status == 429 and exc.code == "budget_exhausted"
            else:
                raise AssertionError("图像编辑未执行零额度限制")
        print("图像编辑零额度拦截通过，未连接图片服务")
    limit = full.WriteLimit(per_ip=1, total=2)
    assert [
        limit.retry_after(ip, t)
        for ip, t in [("a", 0), ("a", 1), ("b", 2), ("c", 3), ("c", 60)]
    ] == [0, 59, 0, 57, 0]
    with serve() as client:
        check_rate(client)
    private = target / "var/files/uploads/private.png"
    private.parent.mkdir(parents=True)
    private.write_bytes(b"private")
    with serve() as client:
        check_public(client)
        assert client.get("/api/image/options/an_probe").status_code == 503
        api = check_design(client)
        payload = {"model": "text", "messages": [{"role": "user", "content": "test"}]}
        assert client.post("/api/llm/chat", json=payload).status_code == 503

    db = target / "var/designs.sqlite3"
    backup = target / "var/backup.sqlite3"
    assert snapshots.copy_snapshot(db, backup) == 1
    try:
        snapshots.copy_snapshot(backup, db)
    except FileExistsError:
        pass
    else:
        raise AssertionError("不得覆盖现有库")
    try:
        snapshots.copy_snapshot(private, target / "var/refused.sqlite3")
    except sqlite3.DatabaseError:
        assert not (target / "var/refused.sqlite3").exists()
    else:
        raise AssertionError("未拒绝损坏的数据库")
    db.rename(target / "var/before.sqlite3")
    assert snapshots.copy_snapshot(backup, db) == 1
    if args.bundle:
        import bundle

        bundle.install(args.bundle, "trial", args.sha256)
        os.environ["DEMO_NAME"] = "trial"
    with (
        patch.dict(
            os.environ,
            RECOGNIZE_UPSTREAM="http://127.0.0.1:1",
            RECOGNIZE_TOKEN=secrets.token_hex(),
            LLM_TEXT_MODEL="test",
            LLM_BASE_URL="http://127.0.0.1:1/v1",
        ),
        serve() as client,
    ):
        assert client.get(api).raise_for_status().json()["id"] == api.rsplit("/", 1)[1]
        client.headers["X-Access-Code"] = os.environ["ACCESS_CODE"]
        raw = cv2.imencode(".png", np.zeros((256, 256, 3), np.uint8))[1].tobytes()
        for response in (
            client.post("/api/llm/chat", json=payload),
            client.post(
                "/api/recognize", files={"file": ("test.png", raw, "image/png")}
            ),
        ):
            assert (
                response.status_code == 429
                and response.json()["error"]["code"] == "budget_exhausted"
            )
        assert (target / "var/llm-budget.sqlite3").is_file()
        print("备份、防覆盖、恢复重启及文本与独立识纹共用零额度通过")
        if args.bundle:
            import playback

            playback.replay(client)
        else:
            print("未传 --bundle，跳过五图离线包验证")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--sha256")
    parser.add_argument(
        "--gateway",
        action="store_true",
        help="仅对本机 8183 测试网关发起未授权写入限流检查",
    )
    args = parser.parse_args()
    if not __debug__:
        parser.error("自检不能禁用断言")
    if args.gateway:
        if args.bundle or args.sha256:
            parser.error("网关检查请单独运行")
        with httpx.Client(base_url="http://127.0.0.1:8183", trust_env=False) as client:
            check_public(client)
            check_rate(client, gateway=True)
        raise SystemExit(0)
    if bool(args.bundle) != bool(args.sha256):
        parser.error("五图包需同时指定 --bundle 和 --sha256")
    var = ROOT / "var"
    var.mkdir(exist_ok=True)
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("LLM_", "RECOGNIZE_", "IMAGE_API_"))
    }
    env.update(
        VAR_DIR="",
        ACCESS_CODE=secrets.token_hex(),
        DAILY_BUDGET="0",
        PUBLIC_ORIGIN=ORIGIN,
        DEMO_NAME="",
    )
    with TemporaryDirectory(dir=var) as tmp, patch.dict(os.environ, env, clear=True):
        check(Path(tmp), args)
