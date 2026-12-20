"""E2 晶格评测：对照人工标注计算第一候选和前三候选的正确率，并记录耗时和失败案例。

用法（仓库根目录）：
    uv run --project services/vision python eval/e2/score.py --set e2 --labels eval/e2/labels/e2-<标注人>.jsonl
    uv run --project services/vision python eval/e2/score.py --set f2 --labels eval/e2/labels/f2-<标注人>.jsonl
    uv run --project services/vision python eval/e2/score.py --set e2        # 没有标注时只测耗时，不出正确率

判定（PLAN 10 节 E2）：晶格向量误差在 5% 以内算对。晶格的基不唯一，所以先把标注和候选都约化成
最短基，再在候选晶格里找与标注两个基向量最接近的格点。两个基向量的相对误差都不超过 5%，
且两个格点构成候选晶格的一组基（面积一致，不是子晶格），才算对。错误按面积比归为半周期、
倍周期、其他和没有晶格。

正式结果要求固定样本集全部具备可计分的人工标注，标注时的工作图尺寸与本次解纹一致。
缺标注或无法判定的样本不从分母里扣除。预演只能用于调试，不能写进 `eval/RESULTS.md`。

每次运行使用新的临时服务目录，不读解纹缓存，耗时是首次分析的耗时。结果写到
`var/eval/e2/score/<样本集>/`：`results.json`、`report.md`，以及每张失败样本的叠图。
"""

import argparse
import json
import math
import re
import statistics
import sys
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from eval.e2 import testset  # noqa: E402

TOL = 0.05
LIMIT_MS = 8000
EXPECTED = {"e2": 50, "f2": 20}
F2_TOP1 = 16
SEARCH = 4  # 在候选晶格里找格点时，系数绝对值的上限
AI_NAMES = re.compile(
    r"claude|codex|gpt|gemini|qwen|llm|(?<![a-z0-9])(?:open)?ai(?![a-z0-9])|模型|自动",
    re.I,
)


# ---------- 晶格比较 ----------


def reduce_basis(a, b) -> tuple[np.ndarray, np.ndarray]:
    """拉格朗日—高斯约化：返回同一晶格的最短基，|a| ≤ |b|。"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    if any(v.shape != (2,) or not np.isfinite(v).all() for v in (a, b)):
        raise ValueError("基向量必须包含两个有限坐标")
    if abs(a[0] * b[1] - a[1] * b[0]) < 1e-9:
        raise ValueError("两个基向量共线，不构成二维晶格")
    if a @ a > b @ b:
        a, b = b, a
    while True:
        mu = round((a @ b) / (a @ a))
        b = b - mu * a
        if b @ b >= a @ a:
            return a, b
        a, b = b, a


def area(a, b) -> float:
    return abs(float(a[0] * b[1] - a[1] * b[0]))


def nearest(target: np.ndarray, c1: np.ndarray, c2: np.ndarray):
    """候选晶格里离 target 最近的非零格点，返回 (格点, 系数, 相对误差)。"""
    best = None
    for i in range(-SEARCH, SEARCH + 1):
        for j in range(-SEARCH, SEARCH + 1):
            if i == j == 0:
                continue
            v = i * c1 + j * c2
            err = float(np.linalg.norm(v - target) / np.linalg.norm(target))
            if best is None or err < best[2]:
                best = (v, (i, j), err)
    return best


def compare(truth_a, truth_b, cand_a, cand_b, tol: float = TOL) -> dict:
    """比较标注晶格和候选晶格。

    返回 `ok`（是否算对）、`errors`（标注两个基向量的相对误差）、`area_ratio`
    （候选原胞面积 ÷ 标注原胞面积）和 `kind`（对、半周期、倍周期、其他）。
    """
    t1, t2 = reduce_basis(truth_a, truth_b)
    try:
        c1, c2 = reduce_basis(cand_a, cand_b)
    except ValueError:
        return {"ok": False, "errors": None, "area_ratio": None, "kind": "其他"}
    v1, k1, e1 = nearest(t1, c1, c2)
    v2, k2, e2 = nearest(t2, c1, c2)
    det = k1[0] * k2[1] - k1[1] * k2[0]
    ratio = area(c1, c2) / area(t1, t2)
    ok = e1 <= tol and e2 <= tol and abs(det) == 1
    if ok:
        kind = "对"
    elif ratio < 1 - tol and _inside(t1, t2, c1, c2, tol):
        kind = "半周期"  # 标注晶格是候选的子晶格：候选单元偏小
    elif ratio > 1 + tol and _inside(c1, c2, t1, t2, tol):
        kind = "倍周期"  # 候选是标注的子晶格：候选单元偏大
    else:
        kind = "其他"
    return {"ok": ok, "errors": [e1, e2], "area_ratio": ratio, "kind": kind}


def _inside(p1, p2, q1, q2, tol: float) -> bool:
    """p1、p2 都接近 q 晶格的格点。"""
    return nearest(p1, q1, q2)[2] <= tol and nearest(p2, q1, q2)[2] <= tol


# ---------- 标注 ----------


def load_labels(paths: list[Path]) -> tuple[dict[str, dict], list[str]]:
    """读标注文件。重复编号须先人工核对，不能靠文件顺序决定真值。"""
    labels: dict[str, dict] = {}
    problems: list[str] = []
    for path in paths:
        for rec in testset.read_jsonl(path):
            rid = rec.get("id", "?")
            if rid in labels:
                problems.append(f"{rid}：存在重复标注，请核对后保留一条")
                continue
            who = rec.get("annotator")
            if not isinstance(who, str) or not who.strip():
                problems.append(f"{rid}：没有标注人")
            elif AI_NAMES.search(who):
                problems.append(f"{rid}：标注人“{who}”看起来是 AI，不算人工真值")
            if rec.get("status") not in ("ok", "none", "unsure"):
                problems.append(f"{rid}：状态应为 ok、none 或 unsure")
            if rec.get("status") == "ok":
                work = rec.get("work")
                valid_work = (
                    isinstance(work, list)
                    and len(work) == 2
                    and all(type(n) is int and n > 0 for n in work)
                )
                if not valid_work:
                    problems.append(f"{rid}：缺少有效的工作图尺寸")
                try:
                    reduce_basis(rec["a"], rec["b"])
                except (KeyError, TypeError, ValueError, OverflowError):
                    problems.append(f"{rid}：基向量缺失、无效或共线")
                    continue
                if not valid_work:
                    continue
            labels[rid] = rec
    return labels, problems


def scaled_truth(label: dict, work: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    """把标注时工作图上的基向量换到本次工作图。尺寸相同时不变。"""
    lw, lh = label["work"]
    sx, sy = work[0] / lw, work[1] / lh
    a = np.array(label["a"], float) * (sx, sy)
    b = np.array(label["b"], float) * (sx, sy)
    return a, b


def judge(label: dict, analysis: dict) -> dict:
    """单张样本的判定。"""
    work = (analysis["image"]["width"], analysis["image"]["height"])
    ta, tb = scaled_truth(label, work)
    rows = [compare(ta, tb, lat["a"], lat["b"]) for lat in analysis["lattices"]]
    top1 = bool(rows) and rows[0]["ok"]
    top3 = any(r["ok"] for r in rows[:3])
    if not rows:
        kind = "没有晶格"
    else:
        kind = rows[0]["kind"]
    return {
        "top1": top1,
        "top3": top3,
        "kind": kind,
        "rank": next((i + 1 for i, r in enumerate(rows) if r["ok"]), None),
        "candidates": rows,
        "work_mismatch": tuple(label["work"]) != work,
    }


# ---------- 汇总 ----------


def summarize(samples: list[dict], labels: dict[str, dict], runs: dict[str, dict]):
    """汇总正确率、耗时和失败案例。`runs` 是编号到单张运行结果。"""
    ids = [s["id"] for s in samples]
    missing = [i for i in ids if i not in labels]
    unsure = [i for i in ids if labels.get(i, {}).get("status") == "unsure"]
    no_lattice = [i for i in ids if labels.get(i, {}).get("status") == "none"]
    scored = [i for i in ids if labels.get(i, {}).get("status") == "ok" and i in runs]
    judged = {i: runs[i]["judge"] for i in scored if runs[i].get("judge")}
    failed_runs = [i for i in ids if runs.get(i, {}).get("error")]
    times = [
        runs[i]["wall_ms"] for i in ids if runs.get(i, {}).get("wall_ms") is not None
    ]
    kinds: dict[str, int] = {}
    for j in judged.values():
        if not j["top1"]:
            kinds[j["kind"]] = kinds.get(j["kind"], 0) + 1
    return {
        "total": len(ids),
        "no_candidates": [i for i in ids if runs.get(i, {}).get("lattices") == []],
        "labeled": len(ids) - len(missing),
        "missing": missing,
        "unsure": unsure,
        "no_lattice": no_lattice,
        "run_errors": failed_runs,
        "scored": len(judged),
        "top1": sum(j["top1"] for j in judged.values()),
        "top3": sum(j["top3"] for j in judged.values()),
        "top1_fail_kinds": kinds,
        "work_mismatch": [i for i, j in judged.items() if j["work_mismatch"]],
        "time_ms": _time_stats(times),
    }


def _time_stats(times: list[int]) -> dict | None:
    if not times:
        return None
    ordered = sorted(times)
    return {
        "n": len(ordered),
        "median": statistics.median(ordered),
        "p90": ordered[min(len(ordered) - 1, math.ceil(0.9 * len(ordered)) - 1)],
        "max": ordered[-1],
        "over_limit": sum(t > LIMIT_MS for t in ordered),
    }


def formal_problems(
    summary: dict, label_problems: list[str], name: str | None = None
) -> list[str]:
    """不能作为正式结果的原因。空列表表示可以作为正式结果。"""
    reasons = list(label_problems)
    if name is None and summary["total"] not in EXPECTED.values():
        reasons.append("样本集张数不符合 E2 或 F2 要求")
    if name is not None and summary["total"] != EXPECTED[name]:
        reasons.append(f"样本集应为 {EXPECTED[name]} 张，实际 {summary['total']} 张")
    if summary["missing"]:
        reasons.append(f"{len(summary['missing'])} 张没有人工标注")
    if summary["no_lattice"]:
        reasons.append(
            f"{len(summary['no_lattice'])} 张标注为没有二维晶格，请复核样本与框选"
        )
    if summary["unsure"]:
        reasons.append(f"{len(summary['unsure'])} 张标注为拿不准")
    if summary["run_errors"]:
        reasons.append(f"{len(summary['run_errors'])} 张原图校验或解纹请求失败")
    if summary["work_mismatch"]:
        reasons.append(f"{len(summary['work_mismatch'])} 张的工作图尺寸与标注时不同")
    if summary["scored"] != summary["total"]:
        reasons.append(f"仅 {summary['scored']}/{summary['total']} 张可计分")
    return reasons


def f2_acceptance(summary: dict) -> dict[str, bool]:
    """只在完成全部标注后判断 F2 的三项验收条件。"""
    t = summary["time_ms"]
    return {
        "top1": summary["top1"] >= F2_TOP1,
        "top3": summary["top3"] == EXPECTED["f2"],
        "time": bool(t) and t["n"] == EXPECTED["f2"] and t["over_limit"] == 0,
    }


def pct(n: int, d: int) -> str:
    return f"{n}/{d} ({n / d:.1%})" if d else "—"


def report(name: str, summary: dict, reasons: list[str], runs: dict, samples) -> str:
    """Markdown 报告。"""
    lines = [f"# E2 晶格评测 · {name}", ""]
    stamp = datetime.now(UTC).isoformat(timespec="seconds")
    if reasons:
        lines += [
            "**预演。** 以下情况尚未解决，不能写进 `eval/RESULTS.md`。",
            "",
            *[f"- {r}" for r in reasons],
            "",
        ]
    else:
        lines += ["正式结果。全部样本均有人工标注并已计分。", ""]
    s = summary
    t = s["time_ms"]
    lines += [
        f"运行时间 {stamp}。样本 {s['total']} 张，已标注 {s['labeled']} 张，"
        f"计分 {s['scored']} 张（标注为没有晶格的 {len(s['no_lattice'])} 张、"
        f"拿不准的 {len(s['unsure'])} 张）。算法未给出候选的有 {len(s['no_candidates'])} 张。",
        "",
        "| 指标 | 结果 |",
        "|---|---|",
    ]
    for key, title in (("top1", "第一候选"), ("top3", "前三候选内")):
        if not s["scored"]:
            lines.append(f"| {title}正确 | —（没有可计分的标注） |")
        elif reasons:
            lines.append(
                f"| {title}已判对（预演，不报正确率） | {s[key]}/{EXPECTED[name]} |"
            )
        else:
            lines.append(f"| {title}正确 | {pct(s[key], EXPECTED[name])} |")
    if t:
        lines += [
            f"| 耗时中位数 | {t['median']:.0f} ms |",
            f"| 耗时 P90 | {t['p90']} ms |",
            f"| 最长耗时 | {t['max']} ms |",
            f"| 超过 8 秒 | {t['over_limit']}/{t['n']} |",
        ]
    if s["top1_fail_kinds"]:
        kinds = "、".join(f"{k} {v}" for k, v in s["top1_fail_kinds"].items())
        lines += ["", f"第一候选错误的类型：{kinds}。"]
    if name == "f2":
        verdict = (
            "预演，暂不判定"
            if reasons
            else ("达标" if all(f2_acceptance(s).values()) else "不达标")
        )
        lines += [
            "",
            f"## F2 验收（{verdict}）",
            "",
            f"第一候选至少正确 {F2_TOP1}/{EXPECTED[name]}，全部图片须在前三候选内命中，单张不超过 8 秒。",
        ]
    lines += [
        "",
        "## 逐张",
        "",
        "| 编号 | 耗时 ms | 候选数 | 第一候选 | 正确候选名次 | 第一候选误差 | 面积比 |",
        "|---|---:|---:|---|---:|---|---:|",
    ]
    for sample in samples:
        r = runs.get(sample["id"], {})
        if r.get("error"):
            lines.append(f"| {sample['id']} | | | 失败：{r['error']} | | | |")
            continue
        j = r.get("judge")
        n = len(r.get("lattices", []))
        if not j:
            lines.append(
                f"| {sample['id']} | {r.get('wall_ms', '')} | {n} | 未计分 | | | |"
            )
            continue
        first = j["candidates"][0] if j["candidates"] else None
        err = (
            "、".join(f"{e:.1%}" for e in first["errors"])
            if first and first["errors"]
            else "—"
        )
        ratio = f"{first['area_ratio']:.2f}" if first and first["area_ratio"] else "—"
        lines.append(
            f"| {sample['id']} | {r['wall_ms']} | {n} | {j['kind']} | "
            f"{j['rank'] or '—'} | {err} | {ratio} |"
        )
    return "\n".join(lines) + "\n"


# ---------- 运行 ----------


def run_all(samples: list[dict], out: Path, labels: dict[str, dict]) -> dict[str, dict]:
    """逐张调用 `/api/analyze`。失败样本画叠图。"""
    import cv2
    from fastapi.testclient import TestClient

    from app.core.settings import Settings
    from app.main import create_app
    from eval.e2 import run as e2run

    runs: dict[str, dict] = {}
    with tempfile.TemporaryDirectory(prefix="e2-score-") as tmp:
        settings = Settings(var_dir=Path(tmp))
        client = TestClient(create_app(settings), raise_server_exceptions=False)
        for sample in samples:
            try:
                data = testset.read_sample(sample)
            except (OSError, ValueError) as exc:
                runs[sample["id"]] = {"error": str(exc)}
                continue
            form = {"source": json.dumps(sample["source"], ensure_ascii=False)}
            if sample["roi"]:
                form["roi"] = json.dumps(sample["roi"])
            started = time.perf_counter()
            resp = client.post(
                "/api/analyze",
                files={"file": (sample["path"].name, data, "application/octet-stream")},
                data=form,
            )
            wall = round((time.perf_counter() - started) * 1000)
            if resp.status_code != 200:
                runs[sample["id"]] = {"error": f"HTTP {resp.status_code}"}
                continue
            an = resp.json()
            rec = {
                "wall_ms": wall,
                "timing_ms": an.get("timing_ms"),
                "work": [an["image"]["width"], an["image"]["height"]],
                "lattices": an["lattices"],
                "warnings": an["warnings"],
            }
            label = labels.get(sample["id"])
            if label and label.get("status") == "ok":
                rec["judge"] = judge(label, an)
            runs[sample["id"]] = rec
            if not rec.get("judge") or not rec["judge"]["top1"]:
                work = cv2.imread(str(settings.files_dir / "work" / f"{an['id']}.png"))
                if work is not None:
                    name = sample["id"].replace(":", "-")
                    sheet = e2run.sheet(work, an, settings.files_dir)
                    cv2.imwrite(str(out / f"{name}.png"), sheet)
    return runs


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--set", choices=("e2", "f2"), required=True, help="样本集")
    parser.add_argument("--labels", type=Path, nargs="*", default=[], help="标注文件")
    args = parser.parse_args(argv)

    sys.path.insert(0, str(ROOT / "services" / "vision"))
    samples = testset.load_samples(args.set)
    labels, problems = load_labels(args.labels)
    problems.extend(
        f"{i}：标注的样本集与 {args.set} 不一致"
        for i, r in labels.items()
        if r.get("set", args.set) != args.set
    )
    unknown = sorted(set(labels) - {s["id"] for s in samples})
    problems += [f"{i}：不在样本集 {args.set} 中" for i in unknown]
    out = ROOT / "var" / "eval" / "e2" / "score" / args.set
    out.mkdir(parents=True, exist_ok=True)
    runs = run_all(samples, out, labels)
    summary = summarize(samples, labels, runs)
    reasons = formal_problems(summary, problems, args.set)
    text = report(args.set, summary, reasons, runs, samples)
    (out / "report.md").write_text(text, "utf-8", newline="\n")
    payload = {
        "set": args.set,
        "formal": not reasons,
        "f2_acceptance": f2_acceptance(summary)
        if args.set == "f2" and not reasons
        else None,
        "reasons": reasons,
        "labels": [p.as_posix() for p in args.labels],
        "summary": summary,
        "runs": runs,
    }
    (out / "results.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), "utf-8", newline="\n"
    )
    print(text)
    print(f"明细和失败叠图在 {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
