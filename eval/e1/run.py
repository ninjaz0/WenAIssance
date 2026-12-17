"""E1 合成基准。默认只运行本地算法，指定至少两个 --model 才会调用服务商。"""

import argparse
import csv
import hashlib
import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from pathlib import Path

import synth
from benchmark import BASE, CONDITIONS, OPTIONS, PROMPT, local, predict
from app.core.cache import engine_fingerprint
from app.core.errors import ApiError
from app.core.llm import LlmClient
from app.core.settings import load_settings

HERE = Path(__file__).parent
GENERATOR = [
    "--name",
    "benchmark",
    "--seed",
    "20261217",
    "--per-group",
    "60",
    "--per-frieze",
    "10",
    "--per-rosette",
    "10",
]
KINDS = {"wallpaper": "四方连续", "frieze": "带饰", "rosette": "团花"}


def dataset():
    path = BASE / "labels.json"
    if not path.is_file() and synth.main(GENERATOR):
        raise SystemExit("未能渲染全部合成图")
    labels = json.loads(path.read_text("utf-8"))
    expected = Counter(
        {
            (comp, group): {"wallpaper": 60, "frieze": 10, "rosette": 5}[comp]
            for comp, groups in OPTIONS.items()
            for group in groups
        }
    )
    if Counter((r["composition"], r["group"]) for r in labels) != expected:
        raise SystemExit("合成集标签不完整，请按说明重新生成")
    fingerprint = hashlib.sha256(path.read_bytes())
    keys = set()
    for row in labels:
        key = row["id"]
        if key in keys or not key.replace("-", "").isalnum():
            raise SystemExit("合成集编号重复或不正确")
        keys.add(key)
        file = BASE / f"{key}.png"
        if not file.exists():
            raise SystemExit(f"缺少 {file.name}，请按说明重新生成")
        fingerprint.update(file.read_bytes())
    fingerprint.update((HERE / "benchmark.py").read_bytes())
    return labels, fingerprint.hexdigest()


def evaluate(jobs, folder, workers, client=None):
    folder.mkdir(parents=True, exist_ok=True)
    paths = {job: folder / f"{job[0]}-{job[1]}.json" for job in jobs}
    todo = [job for job, path in paths.items() if not path.exists()]

    def save(predictions):
        for i, (job, result) in enumerate(zip(todo, predictions, strict=True), 1):
            path = paths[job]
            temp = path.with_suffix(".tmp")
            temp.write_text(json.dumps(result), "utf-8")
            temp.replace(path)
            if i % 100 == 0 or i == len(todo):
                print(
                    f"已完成 {i}/{len(todo)}，复用 {len(jobs) - len(todo)}", flush=True
                )

    if client is not None:
        save(predict(client, job) for job in todo)
    elif todo:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            save(pool.map(local, todo))
    return {job: json.loads(path.read_text("utf-8")) for job, path in paths.items()}


def matrix(path, pairs):
    rows = Counter(pairs)
    columns = sorted({b for _, b in rows} | {a for a, _ in rows})
    with path.open("w", encoding="utf-8", newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["真值/预测", *columns])
        for a in sorted({a for a, _ in rows}):
            writer.writerow([a, *(rows[a, b] for b in columns)])


def report(out, labels, systems):
    out.mkdir(parents=True, exist_ok=True)
    lines = [
        "# E1 合成基准",
        "",
        "编号前缀对应下方矩阵文件。群名须与构成同时正确，空值、错误和无效输出均算错。",
        "clean 为干净图，degraded 为同图经透视、裁切、模糊、加噪和压缩后的结果。",
        "",
        "| 系统 | 档位 | 构成 | 构成正确 | 群名正确 | 错误响应 |",
        "|---|---|---|---:|---:|---:|",
    ]
    if len(systems) < 3:
        lines.insert(2, "尚未完成两个多模态模型的对照，仅报告已跑完的系统。")
    failures = []
    for i, (name, results) in enumerate(systems.items()):
        for condition in CONDITIONS:
            comps, groups = [], []
            for comp, title in KINDS.items():
                n = c = g = errors = 0
                for row in labels:
                    if row["composition"] != comp:
                        continue
                    pred = results[row["id"], condition]
                    actual = pred.get("composition") or "空"
                    group = pred.get("group") or "空"
                    n += 1
                    c += actual == comp
                    g += actual == comp and group == row["group"]
                    errors += "error" in pred
                    comps.append((comp, actual))
                    groups.append((comp + "/" + row["group"], actual + "/" + group))
                    if actual != comp or group != row["group"]:
                        failures.append(
                            {
                                "system": name,
                                "condition": condition,
                                "truth": row,
                                "prediction": pred,
                            }
                        )
                lines.append(
                    f"| {i} {name} | {condition} | {title} | {c}/{n} ({c / n:.1%}) | {g}/{n} ({g / n:.1%}) | {errors} |"
                )
            matrix(out / f"{i}-{condition}-composition.csv", comps)
            matrix(out / f"{i}-{condition}-group.csv", groups)
    (out / "failures.json").write_text(
        json.dumps(failures, ensure_ascii=False, indent=1), "utf-8", newline="\n"
    )
    text = "\n".join(lines) + "\n"
    (out / "results.md").write_text(text, "utf-8", newline="\n")
    print(text, out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--model", action="append", default=[], help="可用的视觉模型名，至少两个不同值"
    )
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument(
        "--quick", action="store_true", help="每个群只取一张，用于流程验证"
    )
    args = parser.parse_args()
    args.model = [name.strip() for name in args.model]
    if args.jobs < 1:
        parser.error("并行数须为正")
    if args.model and (
        len(set(args.model)) < 2 or any(not m.strip() for m in args.model)
    ):
        parser.error("请传入至少两个不同的模型名")
    settings = load_settings()
    if args.model and not settings.llm_base_url:
        parser.error("请先配置服务端 LLM_BASE_URL")
    labels, fingerprint = dataset()
    if args.quick:
        labels = list({(r["composition"], r["group"]): r for r in labels}.values())
    jobs = [(r["id"], cond) for r in labels for cond in CONDITIONS]
    out = BASE / ("quick" if args.quick else "full")
    cache = BASE / "predictions" / fingerprint[:20]
    systems = {"解纹": evaluate(jobs, cache / engine_fingerprint(), args.jobs)}
    report(out, labels, systems)
    for model in dict.fromkeys(args.model):
        client = LlmClient(replace(settings, llm_vision_model=model))
        key = hashlib.sha256(
            json.dumps([settings.llm_base_url, model, PROMPT]).encode()
        ).hexdigest()
        try:
            result = evaluate(jobs, cache / key, 1, client)
        except ApiError as exc:
            raise SystemExit(
                f"模型 {model} 调用中止，已保存进度。{exc.message}"
            ) from exc
        systems[f"模型 {model}"] = result
        report(out, labels, systems)


if __name__ == "__main__":
    main()
