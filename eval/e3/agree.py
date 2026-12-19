"""核对两份独立复核表，只采纳双方均保留且类别一致的图片。"""

import argparse
import csv
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

import samples


def read_review(path, ids, labels):
    rows = {}
    authors = set()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if tuple(reader.fieldnames or ()) != samples.REVIEW_FIELDS:
            raise ValueError(f"{path.name} 表头与复核模板不一致")
        for row in reader:
            if None in row or None in row.values():
                raise ValueError(f"{path.name} 第 {reader.line_num} 行列数不符")
            row = {k: v.strip() for k, v in row.items()}
            key, label, decision = row["id"], row["label_id"], row["decision"]
            if key not in ids or key in rows:
                raise ValueError(f"{path.name} 未知或重复编号 {key}")
            if label and label not in labels:
                raise ValueError(f"{key} 未知类别 {label}")
            if decision not in ("", "keep", "reject", "unsure"):
                raise ValueError(f"{key} 未知结论 {decision}")
            author = unicodedata.normalize("NFKC", row["reviewer"]).casefold()
            author = author.lstrip("'@").strip()
            if author:
                authors.add(author)
            if decision and not author:
                raise ValueError(f"{key} 缺少复核人")
            # 导出进度时可能刚选完结论，还没填完依据或位置。
            if not row["evidence"] or (
                decision == "keep" and not (row["region"] and label)
            ):
                row["decision"] = ""
            rows[key] = row
    if rows.keys() != ids:
        raise ValueError(f"{path.name} 缺少本批次编号，请使用完整模板")
    if len(authors) > 1:
        raise ValueError(f"{path.name} 包含多位复核人，请分别提交独立的表")
    author = next(iter(authors), "")
    if re.search(r"claude|codex|gpt|gemini|qwen|模型|自动|\b(?:ai|llm)\b", author):
        raise ValueError(f"{path.name} 需要人工复核，不能使用模型署名")
    return author, rows


def compare(first, second, ids, labels):
    name_a, a = read_review(first, ids, labels)
    name_b, b = read_review(second, ids, labels)
    if name_a and name_a == name_b:
        raise ValueError("两份复核表的署名相同，需要两人独立复核")
    kept, pending, conflicts, excluded = {}, [], [], []
    for key in sorted(ids):
        left, right = a[key], b[key]
        decisions = (left["decision"], right["decision"])
        if not all(decisions):
            pending.append(key)
        elif decisions == ("keep", "keep") and left["label_id"] == right["label_id"]:
            kept[key] = left["label_id"]
        elif decisions[0] != decisions[1] or decisions[0] == "keep":
            conflicts.append(key)
        else:
            excluded.append(key)
    return kept, pending, conflicts, excluded


def review_batches(reviews, labels, supplement=None):
    """原批和补采分别核对署名及全部编号，合在一起查重，不改写任一批次。"""
    refs = samples.read_lines(samples.ROOT / "data/refs/manifest.jsonl")
    dev = json.loads((samples.ROOT / "eval/e2/curated.json").read_bytes())["images"]
    testset = samples.ROOT / "eval/e2/testset.jsonl"
    e2 = samples.read_lines(testset) if testset.exists() else []
    rows = samples.read_lines(samples.HERE / "candidates.jsonl")
    extra = samples.read_lines(samples.HERE / "supplement.jsonl") if supplement else []
    if supplement and not extra:
        raise ValueError("补采清单为空")
    if {r["sha256"] for r in rows + extra} & {r["sha256"] for r in e2}:
        raise ValueError("E3 与 E2 测试图摘要重复")
    samples.validate(rows + extra, refs + e2, {row["id"] for row in dev}, labels)
    kept, pending, conflicts, excluded = compare(
        *reviews, {row["id"] for row in rows}, labels
    )
    if supplement:
        more, waiting, disagreements, dropped = compare(
            *supplement, {row["id"] for row in extra}, labels
        )
        kept.update(more)
        pending.extend(waiting)
        conflicts.extend(disagreements)
        excluded.extend(dropped)
    return rows + extra, refs, kept, pending, conflicts, excluded


def ready(kept, labels):
    return (
        len(labels) == 24
        and 150 <= len(kept) <= 200
        and set(kept.values()) == set(labels)
    )


def export(path, kept, labels):
    if not ready(kept, labels):
        raise ValueError("未达到 150 至 200 张且覆盖全部 24 类的要求，未写出标签")
    # 模型运行时只使用图片。真值不含馆藏资料、AI 初筛建议和复核人信息。
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        for key, label in sorted(kept.items()):
            stream.write(json.dumps({"id": key, "label_id": label}) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("first", type=Path)
    parser.add_argument("second", type=Path)
    parser.add_argument("--supplement", type=Path, nargs=2, help="另加两份补采 CSV")
    parser.add_argument("--out", type=Path, help="可选，新建独立的计分标签 JSONL")
    args = parser.parse_args()
    labels = samples.taxonomy(samples.knowledge_base())
    try:
        rows, refs, kept, pending, conflicts, excluded = review_batches(
            (args.first, args.second), labels, args.supplement
        )
        counts = Counter(kept.values())
        print(
            f"一致保留 {len(kept)} 张，覆盖 {len(counts)}/24 类，双方存疑或排除 {len(excluded)} 张"
        )
        for title, keys in (("未完成", pending), ("分歧", conflicts)):
            print(f"{title} {len(keys)} 张", " ".join(keys))
        missing = [labels[k]["name"] for k in sorted(labels) if not counts[k]]
        if missing:
            print("缺少类别", "、".join(missing))
        if args.out:
            samples.check_images(rows, refs, False)
            export(args.out, kept, labels)
            print("已写入", args.out)
    except (OSError, ValueError, csv.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
