"""M2 精选图识纹验收。默认只检查本地检索，--live 允许调用真实视觉模型。"""

import argparse
import json
import sys
from pathlib import Path
from time import perf_counter

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "vision"))

from app.core.cache import HIT_WARNING, ResultCache, make_key  # noqa: E402
from app.core.contracts import check_output  # noqa: E402
from app.core.settings import load_settings  # noqa: E402
from app.core.storage import Storage  # noqa: E402
from app.main import create_app  # noqa: E402
from app.routers.recognize import cache_params  # noqa: E402
from app.vision import embed, recognition  # noqa: E402
from app.vision.imageio import decode, to_work  # noqa: E402


def catalog_for(images, records):
    """目录仅从仓库的精选清单生成，不信任外部分发包提供的出处或选区。"""
    catalog = []
    for item in images:
        rec = records[item["id"]]
        if rec["license"] != "CC0":
            raise ValueError("精选图须使用 CC0 馆藏")
        source = {
            k: rec[k]
            for k in ("id", "title", "period", "holder", "license", "url")
            if rec.get(k)
        }
        check_output("source", source)
        path = f"/files/curated/{len(catalog) + 1}.jpg"
        catalog.append({"image": path, "source": source, "roi": item["roi"]})
    return catalog


def prepare(images, records, storage):
    """只分发清单里的五张 CC0 原图。浏览器用相同字节和坐标即可命中预热缓存。"""
    catalog = catalog_for(images, records)
    for entry in catalog:
        rec = records[entry["source"]["id"]]
        raw = (ROOT / rec["image_file"]).read_bytes()
        to_work(decode(raw), entry["roi"])
        storage.save(entry["image"].removeprefix("/files/"), raw)
    storage.save("curated/index.json", json.dumps(catalog, ensure_ascii=False).encode())
    return catalog


def validate(artifacts, key, records):
    if len({a["source"]["id"] for a in artifacts}) != 5:
        raise ValueError(f"{key} 没有五件不同的相似馆藏")
    for artifact in artifacts:
        source = artifact["source"]
        ref = records[source["id"]]
        if (
            source["id"] == key
            or not source["license"]
            or source["license"] != ref["license"]
            or source["url"] != ref["url"]
            or source["url"].split("/")[-1] != source["id"].split(":")[-1]
            or artifact["image"]
            not in (
                ref["image_url"],
                f"/files/refs/met-{source['id'].split(':')[-1]}.jpg",
            )
        ):
            raise ValueError(f"{key} 的相似馆藏元数据不匹配")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", help="允许向服务端配置的模型发送五张精选图的选区"
    )
    parser.add_argument(
        "--prepare", action="store_true", help="只准备解纹页的精选图入口，不调用模型"
    )
    args = parser.parse_args()
    if args.live and args.prepare:
        parser.error("--live 已包含精选图准备，无需同时指定 --prepare")
    settings = load_settings()
    if args.live and settings.recognize_upstream:
        parser.error(
            "预热需要直接连接指定视觉模型，请在本次进程中清空 RECOGNIZE_UPSTREAM"
        )
    if args.live and not (settings.llm_vision_model and settings.llm_base_url):
        parser.error("请先在服务端配置真实视觉模型")
    ref_dir = settings.var_dir / "refs"
    images = json.loads((ROOT / "eval/e2/curated.json").read_text("utf-8"))["images"][
        :5
    ]
    records = {r["id"]: r for r in embed.load_manifest()}
    out = settings.var_dir / "eval" / "e3"
    out.mkdir(parents=True, exist_ok=True)
    results = []
    if args.live or args.prepare:
        catalog = prepare(images, records, Storage(settings.files_dir))
        if args.prepare:
            print(f"已准备 {len(catalog)} 张精选图")
            return
    if not args.live:
        recognition.encoder()
    with TestClient(create_app(settings)) as client:
        if settings.access_code:
            client.headers["X-Access-Code"] = settings.access_code
        for i, item in enumerate(images):
            key = item["id"]
            rec = records[key]
            if rec["license"] != "CC0":
                raise ValueError("精选图须使用 CC0 馆藏")
            raw = (ROOT / rec["image_file"]).read_bytes()
            start = perf_counter()
            row = {"id": key}
            if args.live:
                entry = catalog[i]
                original = client.get(entry["image"])
                original.raise_for_status()
                if original.content != raw:
                    raise ValueError(f"{key} 页面图片与原图字节不一致")
                form = {
                    "roi": json.dumps(entry["roi"]),
                    "source": json.dumps(entry["source"]),
                }
                files = {"file": ("selected.jpg", raw, "image/jpeg")}
                analysis_times = []
                for n in range(2):
                    start = perf_counter()
                    analysis = client.post("/api/analyze", files=files, data=form)
                    analysis_times.append(round((perf_counter() - start) * 1000))
                    analysis.raise_for_status()
                    value = analysis.json()
                    check_output("analysis", value)
                    if not n:
                        analysis_id = value["id"]
                    elif (
                        value["id"] != analysis_id
                        or HIT_WARNING not in value["warnings"]
                        or analysis_times[1] > 1000
                    ):
                        raise RuntimeError(f"{key} 解纹缓存未达标")
                row["analysis_ms"] = analysis_times
                times = []
                for _ in range(2):
                    start = perf_counter()
                    response = client.post(
                        "/api/recognize",
                        files=files,
                        data=form,
                    )
                    times.append(round((perf_counter() - start) * 1000))
                    response.raise_for_status()
                    result = response.json()
                    check_output("recognition", result)
                    hit = HIT_WARNING in result.get("warnings", [])
                    if len(times) == 1:
                        first_id = result["id"]
                        row["first_hit"] = hit
                        initial = result
                    elif not hit or result["id"] != first_id:
                        raise RuntimeError(f"{key} 第二次请求没有命中同一份缓存")
                similar = result["similar"]
                for artifact in similar:
                    image = artifact["image"]
                    if (
                        not image.startswith("/files/")
                        or not client.get(image).is_success
                    ):
                        raise RuntimeError(f"{key} 离线缩略图不可用")
                row.update(
                    ms=times,
                    model=result["model"]["name"],
                    recognition_id=result["id"],
                    analysis_id=analysis_id,
                )
            else:
                work, _ = to_work(decode(raw), item["roi"])
                similar = recognition.retrieve(
                    work, ref_dir, recognition.index_version(ref_dir), [key]
                )
                row["retrieval_ms"] = round((perf_counter() - start) * 1000)
            validate(similar, key, records)
            if args.live:
                # 只为脚本内已核对过的五张图保留一份离线快照，不保存服务地址或密钥。
                offline = ResultCache(
                    settings.var_dir, "recognize", client.app.state.storage
                )
                params = cache_params(ref_dir, entry["roi"], entry["source"])
                initial["warnings"] = [
                    w for w in initial.get("warnings", []) if w != HIT_WARNING
                ]
                offline.put(make_key(raw, params, kind="recognize"), initial)
            row["similar"] = [s["source"]["url"] for s in similar]
            print(key, row.get("ms", row.get("retrieval_ms")), "ms")
            results.append(row)
    name = "recognition.json" if args.live else "retrieval.json"
    (out / name).write_text(
        json.dumps(results, ensure_ascii=False, indent=2), "utf-8", newline="\n"
    )
    if args.live and any(
        r["first_hit"] or r["ms"][0] > 10000 or r["ms"][1] > 1000 for r in results
    ):
        raise SystemExit(
            "存在首轮缓存命中或耗时超标，不能据此确认首轮与缓存耗时全部达标"
        )


if __name__ == "__main__":
    main()
