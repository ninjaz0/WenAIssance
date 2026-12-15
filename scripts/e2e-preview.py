# /// script
# requires-python = ">=3.12"
# dependencies = ["segno==1.6.6","fastapi==0.165.2","uvicorn==0.55.0","httpx==0.29.0","jsonschema[format-nongpl]==4.26.0","ruamel.yaml==0.19.1"]
# ///
"""仅供 C 组本机联调。默认跑隔离测试，加 --serve 启动回环服务。"""

import argparse
import json
import os
from datetime import datetime, timedelta
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from deploy.preview import app, admit_save, designs, mount_built_frontend  # noqa: E402


def test_endpoints():
    with TemporaryDirectory() as tmp, TestClient(app) as client:
        designs.DATABASE = Path(tmp) / "test.sqlite3"
        then = datetime(2026, 12, 14, 10)
        assert admit_save(then, 1, 2)
        assert not admit_save(then, 1, 2)
        assert admit_save(then + timedelta(minutes=1), 1, 2)
        assert not admit_save(then + timedelta(minutes=2), 1, 2)
        assert admit_save(then + timedelta(days=1), 1, 2)
        fixture = ROOT / "docs/contract-drafts/fixtures/design/demo.json"
        data = json.loads(fixture.read_text("utf-8"))
        headers = {"X-Access-Code": os.getenv("ACCESS_CODE", "")}
        assert client.get("/api/designs/missing").status_code == 404
        assert client.post("/api/designs", json={}, headers=headers).status_code == 422
        result = client.post("/api/designs", json=data, headers=headers)
        assert result.status_code == 200, result.text
        saved = result.json()
        assert saved["share_url"] == "/s/" + saved["id"]
        check = client.get("/api/designs/" + saved["id"])
        assert check.json() == {**data, "id": saved["id"]}
        qr = "/api/designs/" + saved["id"] + "/qr.png"
        assert (
            client.get(qr, params={"origin": "https://invalid.invalid"}).status_code
            == 400
        )
        assert client.get(
            qr, params={"origin": "http://127.0.0.1:5174"}
        ).content.startswith(b"\x89PNG")

        # Python 的 $ 也匹配末尾换行之前，. 和 \s 的范围也与 JS 不同，草案写明字符集合。
        def ai(model: str) -> dict:
            return {
                **data,
                "steps": [{**data["steps"][0], "actor": "ai", "model": model}],
            }

        def plan(**patch: str) -> dict:
            return {**data, "outfit": {**data["outfit"], **patch}}

        for bad in (
            {**data, "created": data["created"] + "\n"},
            *(ai(model) for model in (" ", "\x85", "\ufeff", "\x1f")),
            plan(id=data["outfit"]["id"] + "\n"),
            plan(template="garmentcode:a\rb"),
        ):
            assert (
                client.post("/api/designs", json=bad, headers=headers).status_code
                == 422
            ), bad
        for good in (ai("gpt-image-2"), plan(template="garmentcode:skirt_2_panels")):
            assert (
                client.post("/api/designs", json=good, headers=headers).status_code
                == 200
            ), good
        data["outfit"]["patterns"]["main"] = "missing"
        assert (
            client.post("/api/designs", json=data, headers=headers).status_code == 422
        )
        assert (
            client.post(
                "/api/designs",
                content=b"x" * (2 * 1024 * 1024 + 1),
                headers={**headers, "content-type": "application/json"},
            ).status_code
            == 413
        )
        entries = client.get("/api/kb").json()
        assert entries and all(
            k["verified"]["status"] == "verified" or not k["meaning"] for k in entries
        )
        print("通过保存、回读、错误响应、引用、大小限制和知识库校验", len(entries))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--open", action="store_true", help="启动后打开着纹工作台")
    parser.add_argument("--built", action="store_true")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if args.serve:
        import uvicorn

        if args.built:
            mount_built_frontend()

        class PreviewServer(uvicorn.Server):
            async def startup(self, sockets=None):
                await super().startup(sockets)
                if self.started and args.built:
                    url = f"http://127.0.0.1:{args.port}/garment/demo"
                    print(f"着纹工作台 {url}（按 Ctrl+C 停止）", flush=True)
                    if args.open:
                        import webbrowser
                        from threading import Thread

                        Thread(target=webbrowser.open, args=(url,), daemon=True).start()

        PreviewServer(uvicorn.Config(app, host="127.0.0.1", port=args.port)).run()
    else:
        test_endpoints()
