"""对称判别在合成集上的准确率（12/16 验收项）。

用法（仓库根目录，先用 synth.py 生成合成集）：
    uv run --project services/vision python eval/e1/dev.py
    uv run --project services/vision python eval/e1/dev.py --name try

逐张调用 `/api/analyze`（整图，不框选），把 `symmetry.group` 与标签比较：
- 四方连续：群名准确率、旋转次数准确率（群名留空时按通过的旋转操作推旋转次数）
- 团花：旋转次数准确率、群名（Cn / Dn）准确率
群名留空算错，单独计数。全量明细写到 `var/eval/e1/<集名>/results.json`。
使用 `--only` 时只写同目录的 `results-filtered.json`，没有匹配项时不写文件。
"""

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "vision"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi.testclient import TestClient  # noqa: E402

from app.core.settings import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from synth import GROUPS, ORDER  # noqa: E402


def order_of(an: dict) -> int:
    sym = an.get("symmetry") or {}
    group = sym.get("group")
    if group in ORDER:
        return ORDER[group]
    if group and group[0] in "CD":
        return int(group[1:])
    rots = {
        int(op["type"][3:]) for op in sym.get("ops", []) if op["type"].startswith("rot")
    }
    if 6 in rots or {2, 3} <= rots:
        return 6
    return max(rots, default=1)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--name", default="dev")
    parser.add_argument("--only", help="只跑编号以此开头的图，如 p4g")
    args = parser.parse_args(argv)

    base = ROOT / "var" / "eval" / "e1" / args.name
    labels = json.loads((base / "labels.json").read_text("utf-8"))
    output = base / "results.json"
    if args.only is not None:
        prefix = args.only.strip()
        if not prefix:
            parser.error("--only 的编号前缀不能为空")
        labels = [x for x in labels if x["id"].startswith(prefix)]
        if not labels:
            parser.error(f"没有匹配前缀 {prefix!r} 的样本")
        output = base / "results-filtered.json"
    client = TestClient(
        create_app(Settings(var_dir=base / "service")), raise_server_exceptions=False
    )

    results = []
    for lab in labels:
        data = (base / f"{lab['id']}.png").read_bytes()
        resp = client.post("/api/analyze", files={"file": ("x.png", data, "image/png")})
        if resp.status_code != 200:
            results.append({**lab, "error": resp.status_code})
            continue
        an = resp.json()
        sym = an["symmetry"] or {}
        results.append(
            {
                **lab,
                "pred_composition": an["composition"],
                "pred_group": sym.get("group"),
                "pred_order": order_of(an),
                "confidence": sym.get("confidence"),
                "lattice": an["lattices"][0] if an["lattices"] else None,
                "ms": an["timing_ms"],
            }
        )
    output.write_text(
        json.dumps(results, ensure_ascii=False, indent=1), "utf-8", newline="\n"
    )

    print(f"评测明细已写入 {output}")
    for comp, title in (("wallpaper", "四方连续"), ("rosette", "团花")):
        rows = [r for r in results if r["composition"] == comp]
        if not rows:
            continue
        g = sum(r.get("pred_group") == r["group"] for r in rows)
        o = sum(r.get("pred_order") == r["order"] for r in rows)
        empty = sum(r.get("pred_group") is None for r in rows)
        wrong_comp = sum(r.get("pred_composition") != comp for r in rows)
        print(f"\n## {title}（{len(rows)} 张）\n")
        print(f"- 群名准确率 {g}/{len(rows)} = {g / len(rows):.1%}")
        print(f"- 旋转次数准确率 {o}/{len(rows)} = {o / len(rows):.1%}")
        print(f"- 群名留空 {empty} 张；构成判错 {wrong_comp} 张")
        by = defaultdict(Counter)
        for r in rows:
            by[r["group"]][r.get("pred_group") or "空"] += 1
        keys = (
            GROUPS
            if comp == "wallpaper"
            else sorted(by, key=lambda k: (int(k[1:]), k[0]))
        )
        print("\n| 真值 | 对 | 判成 |\n|---|---:|---|")
        for k in keys:
            if k not in by:
                continue
            c = by[k]
            other = "，".join(f"{p} {n}" for p, n in c.most_common() if p != k)
            print(f"| {k} | {c[k]}/{sum(c.values())} | {other} |")
    ms = [r["ms"] for r in results if "ms" in r]
    if ms:
        print(f"\n单张耗时中位数 {sorted(ms)[len(ms) // 2]} ms，最长 {max(ms)} ms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
