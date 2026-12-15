"""E5 描述统计。实测与自述配对汇总，未完成者仅计入完成率。"""

import csv
import sys
import re
from pathlib import Path
from math import isfinite
from statistics import median


def positive(value: str) -> float:
    n = float(value)
    if not isfinite(n) or n <= 0:
        raise ValueError("用时必须是正数")
    return n


def summarize(rows: list[dict[str, str]]) -> str:
    seen = set()
    actual = []
    paired = []
    for row in rows:
        tag = row["participant"]
        if not re.fullmatch("P[0-9]{2}", tag) or tag in seen:
            raise ValueError("请使用不重复的匿名编号 P01、P02 等")
        seen.add(tag)
        if row["completed"] not in {"yes", "no"}:
            raise ValueError(f"{tag} 的完成状态应为 yes 或 no")
        seconds = positive(row["elapsed_seconds"])
        usual = positive(row["usual_minutes"]) if row["usual_minutes"] else None
        if row["completed"] == "yes":
            actual.append(seconds)
            if usual is not None:
                paired.append((seconds, usual))
    if not seen:
        return "尚无参与者记录，不能报告用时或完成率。"
    lines = [f"完成任务 {len(actual)}/{len(seen)} 人。"]
    if not 3 <= len(rows) <= 5:
        lines.append("参与人数不在 E5 计划的 3 至 5 人范围内。")
    if actual:
        lines.append(f"完成者实测用时中位数 {median(actual):.1f} 秒。")
    if paired:
        differences = [usual * 60 - sec for sec, usual in paired]
        lines.append(
            f"可配对 {len(paired)} 人。自述常规用时减去实测用时，差值中位数 {median(differences):.1f} 秒。"
        )
    else:
        lines.append("没有可配对的自述常规用时。")
    lines.append("常规用时为参与者自述，未进行同条件对照实验。")
    return "\n".join(lines)


if __name__ == "__main__":
    path = (
        Path(sys.argv[1])
        if len(sys.argv) > 1
        else Path(__file__).with_name("session.csv")
    )
    with path.open(encoding="utf-8-sig", newline="") as file:
        print(summarize(list(csv.DictReader(file))))
