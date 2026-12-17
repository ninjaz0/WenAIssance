"""M2 精选图识纹验收。默认只检查本地检索，--live 允许调用真实视觉模型。"""

import argparse
import json
import sys
from pathlib import Path
from time import perf_counter

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "vision"))

from app.core.cache import HIT_WARNING  # noqa: E402
from app.core.contracts import check_output  # noqa: E402
from app.core.settings import load_settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.vision import embed, recognition  # noqa: E402
from app.vision.imageio import decode, to_work  # noqa: E402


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
            or artifact["image"] != ref["image_url"]
        ):
            raise ValueError(f"{key} 的相似馆藏元数据不匹配")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", help="允许向服务端配置的模型发送五张精选图的选区"
    )
    args = parser.parse_args()
    settings = load_settings()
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
    if not args.live:
        recognition.encoder()
    with TestClient(create_app(settings)) as client:
        if settings.access_code:
            client.headers["X-Access-Code"] = settings.access_code
        for item in images:
            key = item["id"]
            rec = records[key]
            if rec["license"] != "CC0":
                raise ValueError("精选图须使用 CC0 馆藏")
            raw = (ROOT / rec["image_file"]).read_bytes()
            start = perf_counter()
            row = {"id": key}
            if args.live:
                source = {
                    k: rec[k]
                    for k in ("id", "title", "period", "holder", "license", "url")
                    if rec.get(k)
                }
                times = []
                for _ in range(2):
                    start = perf_counter()
                    response = client.post(
                        "/api/recognize",
                        files={"file": ("selected.jpg", raw, "image/jpeg")},
                        data={
                            "roi": json.dumps(item["roi"]),
                            "source": json.dumps(source),
                        },
                    )
                    times.append(round((perf_counter() - start) * 1000))
                    response.raise_for_status()
                    result = response.json()
                    check_output("recognition", result)
                    hit = HIT_WARNING in result.get("warnings", [])
                    if len(times) == 1:
                        first_id = result["id"]
                        row["first_hit"] = hit
                    elif not hit or result["id"] != first_id:
                        raise RuntimeError(f"{key} 第二次请求没有命中同一份缓存")
                similar = result["similar"]
                row.update(ms=times, model=result["model"]["name"])
            else:
                work, _ = to_work(decode(raw), item["roi"])
                similar = recognition.retrieve(
                    work, ref_dir, recognition.index_version(ref_dir), [key]
                )
                row["retrieval_ms"] = round((perf_counter() - start) * 1000)
            validate(similar, key, records)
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
