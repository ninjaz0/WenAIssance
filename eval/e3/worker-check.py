"""由 demo.mjs --worker --check 调用。用没有索引和模型配置的主服务访问本机算力进程。"""

from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

import curated
import playback
from app.core.cache import HIT_WARNING
from app.core.contracts import check_output
from app.core.llm import LlmClient
from app.core.settings import Settings, load_settings
from app.main import create_app
from app.ping import ping


def main():
    worker = load_settings()
    if not worker.recognize_token or worker.llm_base_url != "http://127.0.0.1:19383/v1":
        raise SystemExit("请使用 node eval/e3/demo.mjs --worker --check 运行本机自检")
    if not ping(LlmClient(worker)):
        raise SystemExit("本机模型连通检查失败")
    records, _ = playback.inputs()
    raw = (worker.var_dir / "refs/images/met-70996-web-large.jpg").read_bytes()
    with TemporaryDirectory(dir=worker.var_dir) as tmp:
        main = Settings(
            var_dir=Path(tmp),
            recognize_upstream="http://127.0.0.1:18000",
            recognize_timeout=30,
            recognize_token=worker.recognize_token,
        )
        with TestClient(create_app(main)) as client:
            req = {"file": ("photo.jpg", raw, "image/jpeg")}
            result = client.post("/api/recognize", files=req).raise_for_status().json()
            check_output("recognition", result)
            curated.validate(result["similar"], None, records)
            if result["model"]["name"] != "qwen3-vl-2b":
                raise ValueError("识纹模型与演示配置不符")
            print(f"新图识纹通过，耗时 {result['timing_ms']} ms，核对相似馆藏 5 件")
            second = client.post("/api/recognize", files=req).raise_for_status().json()
            if second["id"] != result["id"] or HIT_WARNING not in second["warnings"]:
                raise ValueError("主服务未命中缓存")
        # 换新版本号避免使用刚写入的缓存，错误令牌不能被当成前端访问码错误。
        bad = replace(main, recognize_token="wrong", recognize_revision="denied")
        with TestClient(create_app(bad)) as client:
            if client.post("/api/recognize", files=req).status_code != 503:
                raise ValueError("算力机令牌错误时应返回 503")
            playback.analyze(client, raw, {})
            print("主机缓存、错误令牌拒绝、识纹失败后解纹通过")


if __name__ == "__main__":
    main()
