"""E1 合成基准。默认只跑解纹，--local 追加两个本机视觉模型。"""

import argparse
import csv
import hashlib
import json
import os
import re
import tempfile
import time
from collections import Counter, deque
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

import synth
from benchmark import BASE, CONDITIONS, OPTIONS, PROMPT, local, predict, valid_answer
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


# 两个本机模型使用同一组选项，只约束输出格式。每个构成都允许群名留空。
OUTPUT = {
    "type": "json_schema",
    "json_schema": {
        "name": "e1",
        "strict": True,
        "schema": {
            "oneOf": [
                {
                    "type": "object",
                    "properties": {
                        "composition": {"const": comp},
                        "group": {"enum": [*groups, None]},
                    },
                    "required": ["composition", "group"],
                    "additionalProperties": False,
                }
                for comp, groups in [*OPTIONS.items(), (None, [])]
            ],
        },
    },
}


LOCAL_OPTIONS = {"temperature": 0, "max_tokens": 64, "response_format": OUTPUT}


class LocalVision(LlmClient):
    """只向指定的本机端口发送合成图，既不使用团队密钥，也不回退到远端。"""

    def __init__(self, settings, model, port):
        super().__init__(
            replace(
                settings,
                llm_vision_model=model,
                llm_base_url=f"http://127.0.0.1:{port}/v1",
                llm_api_key=os.getenv("E1_LOCAL_KEY"),
                # 仅回环推理使用独立日志，不占用线上服务的每日调用额度。
                var_dir=settings.var_dir / "eval" / "e1" / "local",
                daily_budget=None,
            )
        )

    def chat(self, body):
        result = super().chat({**body, **LOCAL_OPTIONS})
        if result.get("model") != self.settings.llm_vision_model:
            raise ApiError(
                502,
                "unexpected_model",
                "本地服务返回的模型名与评测参数不符，请检查端口和别名",
            )
        return result


def model_fingerprint(client):
    settings = client.settings
    params = LOCAL_OPTIONS if isinstance(client, LocalVision) else "default"
    request = [settings.llm_base_url, settings.llm_vision_model, PROMPT, params]
    return hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()


def valid_prediction(result, client) -> bool:
    if not isinstance(result, dict):
        return False
    if set(result) == {"error"}:
        code = result["error"]
        if client is None:
            return type(code) is int and 400 <= code < 600
        return code == "invalid_model_output"
    comp, group = result.get("composition"), result.get("group")
    if client is None:
        if set(result) != {"composition", "group", "order"}:
            return False
        order = result["order"]
        if type(order) is not int or order < 1:
            return False
        if comp in ("single", "unknown"):
            return group is None
        if comp == "rosette" and group is not None:
            # 解纹可返回合成集选项外的团花阶数，仍应保留这类误判。
            return (
                isinstance(group, str)
                and re.fullmatch(r"[CD][1-9][0-9]*", group) is not None
                and group[1:] == str(order)
            )
        return comp is not None and valid_answer(comp, group)
    if set(result) != {"composition", "group", "model"} or not valid_answer(
        comp, group
    ):
        return False
    model = result["model"]
    if isinstance(client, LocalVision):
        return model == client.settings.llm_vision_model
    return model is None or (isinstance(model, str) and bool(model.strip()))


def read_prediction(path, client):
    try:
        result = json.loads(path.read_text("utf-8"))
    except (FileNotFoundError, ValueError):
        return None
    return result if valid_prediction(result, client) else None


def save_prediction(path, result):
    # 临时文件与目标同目录，独立进程可以同时续跑同一个样本。
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        temp = Path(folder) / path.name
        temp.write_text(json.dumps(result), "utf-8")
        # Windows 上另一个进程刚替换目标文件时，句柄可能还未释放。
        for attempt in range(5):
            try:
                temp.replace(path)
                return
            except PermissionError as exc:
                if getattr(exc, "winerror", None) not in (5, 32, 33) or attempt == 4:
                    raise
                time.sleep(0.01 * 2**attempt)


def evaluate(jobs, folder, workers, client=None):
    folder.mkdir(parents=True, exist_ok=True)
    paths = {job: folder / f"{job[0]}-{job[1]}.json" for job in jobs}
    results = {job: read_prediction(path, client) for job, path in paths.items()}
    todo = [job for job, result in results.items() if result is None]

    def save(predictions):
        for i, (job, result) in enumerate(zip(todo, predictions, strict=True), 1):
            save_prediction(paths[job], result)
            results[job] = result
            if i % 100 == 0 or i == len(todo):
                print(
                    f"已完成 {i}/{len(todo)}，复用 {len(jobs) - len(todo)}", flush=True
                )

    if client is not None and workers > 1 and todo:
        # 按输入顺序写入，避免并发响应错位。同时只保留 workers 个在途请求。
        with ThreadPoolExecutor(max_workers=workers) as pool:

            def concurrent():
                pending = deque()
                for job in todo:
                    pending.append(pool.submit(predict, client, job))
                    if len(pending) == workers:
                        yield pending.popleft().result()
                while pending:
                    yield pending.popleft().result()

            save(concurrent())
    elif client is not None:
        save(predict(client, job) for job in todo)
    elif todo:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            save(pool.map(local, todo))
    return results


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
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        "--local", action="store_true", help="使用文档中的两个本机模型和端口"
    )
    parser.add_argument(
        "--model", action="append", default=[], help="可用的视觉模型名，至少两个不同值"
    )
    parser.add_argument(
        "--local-port",
        type=int,
        action="append",
        default=[],
        help="按模型顺序给出本机 OpenAI 兼容端口，仅直连 127.0.0.1",
    )
    parser.add_argument(
        "--model-jobs", type=int, default=1, help="本机模型的并发数，远端始终串行"
    )
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument(
        "--quick", action="store_true", help="每个群只取一张，用于流程验证"
    )
    args = parser.parse_args()
    if args.local:
        if args.model or args.local_port:
            parser.error("--local 已指定模型和端口，不能再传 --model 或 --local-port")
        args.model = ["qwen35-08b", "qwen3-vl-2b"]
        args.local_port = [19382, 19381]
    args.model = [name.strip() for name in args.model]
    if args.jobs < 1:
        parser.error("并行数须为正")
    if args.model and (
        len(set(args.model)) < 2
        or len(set(args.model)) != len(args.model)
        or any(not m.strip() for m in args.model)
    ):
        parser.error("请传入至少两个不同的模型名")
    if args.local_port and (
        len(args.local_port) != len(args.model)
        or any(p < 1 or p > 65535 for p in args.local_port)
    ):
        parser.error("请为每个模型指定一个有效的本机端口")
    if args.model_jobs < 1 or (args.model_jobs > 1 and not args.local_port):
        parser.error("多并发仅适用于本机模型，参数必须为正数")
    settings = load_settings()
    if args.model and not args.local_port and not settings.llm_base_url:
        parser.error("请先配置服务端 LLM_BASE_URL")
    labels, fingerprint = dataset()
    if args.quick:
        labels = list({(r["composition"], r["group"]): r for r in labels}.values())
    jobs = [(r["id"], cond) for r in labels for cond in CONDITIONS]
    out = BASE / ("quick" if args.quick else "full")
    cache = BASE / "predictions" / fingerprint[:20]
    systems = {"解纹": evaluate(jobs, cache / engine_fingerprint(), args.jobs)}
    # 仅跑算法或对照中断时，不覆盖上一次完整的对照结果。
    if not args.model:
        report(out / "algorithm", labels, systems)
        return
    for i, model in enumerate(args.model):
        if args.local_port:
            client = LocalVision(settings, model, args.local_port[i])
        else:
            client = LlmClient(replace(settings, llm_vision_model=model))
        key = model_fingerprint(client)
        try:
            result = evaluate(jobs, cache / key, args.model_jobs, client)
        except ApiError as exc:
            raise SystemExit(
                f"模型 {model} 调用中止，已保存进度。{exc.message}"
            ) from exc
        systems[f"模型 {model}"] = result
    report(out, labels, systems)


if __name__ == "__main__":
    main()
