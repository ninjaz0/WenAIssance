"""从真实 HTTP 入口或隔离的测试客户端核对演示数据，不给普通上传套用精选图结果。"""

import json
from pathlib import Path
from time import perf_counter

import httpx

import curated
from app.core.cache import HIT_WARNING, ResultCache, make_key
from app.core.contracts import check_output
from app.core.settings import load_settings
from app.core.storage import Storage
from app.routers.recognize import cache_params
from app.vision import embed
from app.vision.imageio import decode


def inputs():
    records = {r["id"]: r for r in embed.load_manifest()}
    images = json.loads((curated.ROOT / "eval/e2/curated.json").read_bytes())["images"][
        :5
    ]
    return records, curated.catalog_for(images, records)


def offline_key(folder, entry, raw):
    params = cache_params(folder / "refs", entry["roi"], entry["source"])
    return make_key(raw, params, kind="recognize")


def identify(client, raw, form):
    response = client.post(
        "/api/recognize", data=form, files={"file": ("photo.jpg", raw, "image/jpeg")}
    )
    response.raise_for_status()
    result = response.json()
    check_output("recognition", result)
    if len(result["similar"]) != 5:
        raise ValueError("相似馆藏不足五件")
    for hit in result["similar"]:
        url = hit["image"]
        if not url.startswith("/files/refs/"):
            raise ValueError("相似馆藏缺少本地缩略图")
        decode(client.get(url).raise_for_status().content)
    return result


def analyze(client, raw, form):
    response = client.post(
        "/api/analyze", data=form, files={"file": ("photo.jpg", raw, "image/jpeg")}
    )
    response.raise_for_status()
    result = response.json()
    check_output("analysis", result)
    return result


def replay(client, *, warm=None):
    records, catalog = inputs()
    if client.get("/files/curated/index.json").raise_for_status().json() != catalog:
        raise ValueError("精选图与推荐选区不匹配")
    for entry in catalog:
        key = entry["source"]["id"]
        raw = client.get(entry["image"]).raise_for_status().content
        if (
            warm is not None
            and raw
            != (
                warm / "refs/images" / Path(records[key]["image_file"]).name
            ).read_bytes()
        ):
            raise ValueError(f"{key} 精选图与馆藏原图不符")
        form = {k: json.dumps(entry[k]) for k in ("roi", "source")}
        rec = identify(client, raw, form)
        curated.validate(rec["similar"], key, records)
        if warm is None:
            if HIT_WARNING not in rec.get("warnings", []):
                raise ValueError(f"{key} 离线识纹未命中缓存")
        else:
            # 只为来自脚本指定本机模型的五张 CC0 图保留离线快照。
            if rec["model"]["name"] != "qwen3-vl-2b":
                raise ValueError("演示模型不符")
            rec["warnings"] = [w for w in rec.get("warnings", []) if w != HIT_WARNING]
            cache = ResultCache(warm, "recognize", Storage(warm / "files"))
            cache_key = offline_key(warm, entry, raw)
            if cache.get(cache_key, contract="recognition") is None:
                cache.put(cache_key, rec)
        first = analyze(client, raw, form)
        again = analyze(client, raw, form)
        if first["id"] != again["id"] or HIT_WARNING not in again["warnings"]:
            raise ValueError(f"{key} 解纹未命中缓存")
        cell = again.get("cell")
        if not cell:
            raise ValueError(f"{key} 循环单元或证据图缺失")
        for field in ("image", "evidence"):
            decode(client.get(cell[field]).raise_for_status().content)
        print(f"{key} 识纹、五张缩略图、解纹和缓存通过")


def check_demo(client, folder: Path, live: bool):
    health = client.get("/api/health").raise_for_status().json()
    if health["llm_configured"] != live:
        raise ValueError("服务模式不符")
    replay(client, warm=folder if live else None)
    # 不带 source 和 roi，走普通上传入口。完整模式使用精选集以外的馆藏。
    path = "refs/images/met-70996-web-large.jpg" if live else "files/curated/1.jpg"
    raw = (folder / path).read_bytes()
    if live:
        start = perf_counter()
        result = identify(client, raw, {})
        elapsed = perf_counter() - start
        second = identify(client, raw, {})
        if result["id"] != second["id"] or HIT_WARNING not in second["warnings"]:
            raise ValueError("重复上传未使用同一份识纹结果")
        kind = "缓存" if HIT_WARNING in result.get("warnings", []) else "本机推理"
        print(f"普通上传通过，{kind} {elapsed:.2f} 秒")
    else:
        response = client.post(
            "/api/recognize", files={"file": ("photo.jpg", raw, "image/jpeg")}
        )
        if (
            response.status_code != 503
            or response.json()["error"]["code"] != "llm_not_configured"
        ):
            raise ValueError("离线模式不应为普通上传返回精选图答案")
        print("普通上传已提示未配置模型")
    analyze(client, raw, {})
    print("普通解纹通过")


if __name__ == "__main__":
    settings = load_settings()
    with httpx.Client(
        base_url="http://127.0.0.1:15173", timeout=45, trust_env=False
    ) as client:
        if settings.access_code:
            client.headers["X-Access-Code"] = settings.access_code
        check_demo(client, settings.var_dir, bool(settings.llm_vision_model))
