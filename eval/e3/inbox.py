"""离线检查统一标注页的导出结果。只有显式指定 --run 才运行对应的评测。"""

import argparse
import csv
import json
import sys
from pathlib import Path

import agree
import evaluate
import samples
from app.core.errors import ApiError

ROOT = samples.ROOT
INBOX = ROOT / "var/eval/inbox"


def receive(folder, pattern, count, *, catalog=None):
    paths = sorted(p for p in folder.glob(pattern) if p.is_file())
    if catalog and len(paths) == 1:
        ids = {row["id"] for row in samples.read_lines(samples.HERE / catalog)}
        _, rows = agree.read_review(
            paths[0], ids, samples.taxonomy(samples.knowledge_base())
        )
        n = sum(bool(row["decision"]) for row in rows.values())
        print(f"单份复核表已完成 {n}/{len(ids)} 张，还需第二人独立复核")
    if len(paths) != count:
        raise ValueError(
            f"{pattern} 收到 {len(paths)}/{count} 份，请放入缺件或另存旧版后重试"
        )
    return paths


def lattice(folder, name, run):
    paths = receive(folder, f"{name}-*.jsonl", 1)
    rows = samples.read_lines(paths[0])
    if any(
        not isinstance(row, dict)
        or row.get("set") != name
        or not isinstance(row.get("id"), str)
        for row in rows
    ):
        raise ValueError("任务或编号不符，请使用统一标注页的“导出结果”")
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("编号重复，请核对标注")
    count = sum(r.get("status") == "ok" for r in rows)
    print(f"已导出 {len(rows)} 张，其中 {count} 张标为可判定")

    if not (ROOT / "eval/e2/score.py").is_file():
        raise ValueError("当前版本缺少 #45，需在含该改动的副本核验固定样本和计分")
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from eval.e2 import score

    items = score.testset.load_samples(name)
    expected = {r["id"] for r in items}
    labels, problems = score.load_labels(paths)
    if problems:
        raise ValueError("、".join(problems[:3]))
    if labels.keys() != expected or len(expected) != score.EXPECTED[name]:
        raise ValueError(
            f"固定样本应有 {score.EXPECTED[name]} 张，缺 {len(expected - labels.keys())} 张，"
            f"多 {len(labels.keys() - expected)} 张，请核对编号"
        )
    if count != len(expected):
        raise ValueError("仍有拿不准或无二维晶格的样本，请人工核对")
    if not run:
        for item in items:
            try:
                score.testset.read_sample(item)
            except ValueError as exc:
                raise ValueError(f"{item['id']}：{exc}") from exc
    if run:
        score.main(["--set", name, "--labels", str(paths[0])])
        out = ROOT / "var/eval/e2/score" / name / "results.json"
        if not json.loads(out.read_bytes())["formal"]:
            raise ValueError("本次为预演，请检查报告中的失败或尺寸不符记录")


def motifs(folder, supplement, run):
    reviews = receive(folder, "e3-*.csv", 2, catalog="candidates.jsonl")
    extras = (
        receive(folder, "supplement-e3-*.csv", 2, catalog="supplement.jsonl")
        if supplement
        else None
    )
    options = samples.taxonomy(samples.knowledge_base())
    rows, truth = evaluate.select_samples(reviews, options, extras)
    print(f"一致保留 {len(truth)} 张，覆盖全部 24 类")
    if run:
        evaluate.run(rows, truth, options)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=INBOX, help="标注结果所在目录")
    parser.add_argument(
        "--supplement", action="store_true", help="另核对两份 E3 补采表"
    )
    parser.add_argument("--run", choices=["e2", "f2", "e3"], help="只检查并运行指定组")
    args = parser.parse_args(argv)
    if args.supplement and args.run in ("e2", "f2"):
        parser.error("补采表只适用于 E3")
    print("收件目录", args.folder)
    ok = True
    for name in [args.run] if args.run else ["e2", "f2", "e3"]:
        print(f"[{name.upper()}]")
        try:
            if name == "e3":
                if not args.supplement and any(args.folder.glob("supplement-e3-*.csv")):
                    print("补采表已单独留存，确认纳入时加 --supplement")
                motifs(args.folder, args.supplement, bool(args.run))
            else:
                lattice(args.folder, name, bool(args.run))
        except (ValueError, OSError, csv.Error, RuntimeError, ApiError) as exc:
            print("未通过", exc)
            ok = False
            continue
        if not args.run:
            extra = " --supplement" if name == "e3" and args.supplement else ""
            print(f"预检通过，可用 --run {name}{extra} 计分")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
