"""E1 合成基准：用纹谱引擎渲染已知对称群的纹样图，供对称判别做开发和评测。

用法（仓库根目录，需先 `pnpm setup`）：
    uv run --project services/vision python eval/e1/synth.py            # 开发集：17 群各 20 张，团花 C2–D8 各 10 张
    uv run --project services/vision python eval/e1/synth.py --per-group 3 --per-rosette 2   # 快速试跑

输出写到 `var/eval/e1/<集名>/`（不进仓库）：
- `<编号>.json`：纹谱，`<编号>.png`：渲染图
- `labels.json`：每张图的构成、群名和旋转次数

母题是随机的不规则多边形，本身没有对称性，所以图里的对称全部来自群。
同一随机种子生成的集合完全相同。
"""

import argparse
import json
import math
import random
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "packages" / "wenpu" / "src" / "cli.ts"

GROUPS = [
    "p1", "p2", "pm", "pg", "cm", "pmm", "pmg", "pgg", "cmm",
    "p4", "p4m", "p4g", "p3", "p3m1", "p31m", "p6", "p6m",
]  # fmt: skip
ORDER = {
    **dict.fromkeys(["p1", "pm", "pg", "cm"], 1),
    **dict.fromkeys(["p2", "pmm", "pmg", "pgg", "cmm"], 2),
    **dict.fromkeys(["p4", "p4m", "p4g"], 4),
    **dict.fromkeys(["p3", "p3m1", "p31m"], 3),
    **dict.fromkeys(["p6", "p6m"], 6),
}
FRIEZES = ["p1", "p11g", "p1m1", "p11m", "p2", "p2mg", "p2mm"]
SQUARE = {"p4", "p4m", "p4g"}
HEX = {"p3", "p3m1", "p31m", "p6", "p6m"}

# 底色和前景色成对取，保证对比
GROUNDS = ["#F4ECD8", "#1F2A44", "#EFE3C2", "#2E3B2F", "#F7F1E8"]
INKS = ["#9B2D20", "#C9A45C", "#2B5F75", "#6B3E26", "#3C6E47", "#D9B26F", "#8C4A6B"]

REGION_MM = 200  # 四方连续的渲染区域边长
PX = 900  # 渲染图边长


def blob(rng: random.Random) -> str:
    """5–8 个顶点的不规则多边形，在 100×100 的框里，故意偏向一侧以免近似对称。"""
    n = rng.randint(5, 8)
    angles = sorted(rng.uniform(0, 2 * math.pi) for _ in range(n))
    pts = []
    for t in angles:
        r = rng.uniform(18, 48)
        pts.append((50 + r * math.cos(t), 50 + r * math.sin(t)))
    pts.append((50 + rng.uniform(30, 48), 50 + rng.uniform(-6, 6)))  # 一个尖角
    pts.sort(key=lambda p: math.atan2(p[1] - 50, p[0] - 50))
    return "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts) + " Z"


def motifs(rng: random.Random, inks: list[str]) -> tuple[dict, list[dict]]:
    found = {}
    palette = []
    for i, ink in enumerate(inks):
        palette.append({"id": f"c{i + 1}", "hex": ink})
        found[f"m{i + 1}"] = {
            "kind": "path",
            "viewBox": [0, 0, 100, 100],
            "paths": [{"d": blob(rng), "fill": f"c{i + 1}"}],
        }
    return found, palette


def items(rng: random.Random, names: list[str], cell_w: float, k: int) -> list[dict]:
    out = []
    for i in range(k):
        out.append(
            {
                "motif": names[i % len(names)],
                "at": [
                    round(rng.uniform(0.05, 0.95), 3),
                    round(rng.uniform(0.05, 0.95), 3),
                ],
                "size": round(cell_w * rng.uniform(0.22, 0.38), 2),
                "rotate": round(rng.uniform(0, 360), 1),
            }
        )
    return out


def wallpaper(rng: random.Random, group: str, wid: str) -> dict:
    w = rng.uniform(32, 52)
    if group in SQUARE:
        h = w
    elif group in HEX:
        h = w * math.sqrt(3)
    else:
        h = w * rng.uniform(0.7, 1.4)
    ground = rng.choice(GROUNDS)
    inks = rng.sample(INKS, rng.randint(2, 3))
    found, palette = motifs(rng, inks)
    # 小群单元里的母题少，图案会稀，多放几个
    k = rng.randint(2, 3) if ORDER[group] >= 3 else rng.randint(3, 4)
    return {
        "version": "0.1",
        "id": f"wp_{wid}",
        "name": f"合成 {group}",
        "unit": "mm",
        "sources": [],
        "palette": [{"id": "ground", "hex": ground}, *palette],
        "motifs": found,
        "repeat": {"w": round(w, 4), "h": round(h, 4)},
        "layers": [
            {"type": "fill", "id": "ground", "color": "ground"},
            {
                "type": "wallpaper",
                "id": "main",
                "group": group,
                "items": items(rng, list(found), w, k),
            },
        ],
        "provenance": {"parent": None, "ops": [], "ai": [], "human": []},
    }


def rosette(rng: random.Random, group: str, wid: str) -> dict:
    w = 160.0
    ground = rng.choice(GROUNDS)
    inks = rng.sample(INKS, 2)
    found, palette = motifs(rng, inks)
    its = []
    for i, name in enumerate(found):
        r = rng.uniform(0.12, 0.3) if i == 0 else rng.uniform(0.25, 0.36)
        t = rng.uniform(0, 2 * math.pi)
        its.append(
            {
                "motif": name,
                "at": [
                    round(0.5 + r * math.cos(t), 3),
                    round(0.5 + r * math.sin(t), 3),
                ],
                "size": round(w * rng.uniform(0.12, 0.2), 2),
                "rotate": round(rng.uniform(0, 360), 1),
            }
        )
    return {
        "version": "0.1",
        "id": f"wp_{wid}",
        "name": f"合成团花 {group}",
        "unit": "mm",
        "sources": [],
        "palette": [{"id": "ground", "hex": ground}, *palette],
        "motifs": found,
        "repeat": {"w": w, "h": w},
        "layers": [
            {"type": "fill", "id": "ground", "color": "ground"},
            {"type": "rosette", "id": "main", "group": group, "items": its},
        ],
        "provenance": {"parent": None, "ops": [], "ai": [], "human": []},
    }


def node() -> str:
    found = shutil.which("node")
    if not found:
        raise SystemExit("找不到 node，请先安装 Node 24 并运行 pnpm setup")
    return found


def render(job: tuple[Path, str | None, float]) -> str | None:
    path, region, dpi = job
    args = [node(), str(CLI), "render", str(path), "--png", "--dpi", f"{dpi:.4f}"]
    args += ["--out", str(path.with_suffix(".png"))]
    if region:
        args += ["--region", region]
    done = subprocess.run(
        args, cwd=ROOT, capture_output=True, text=True, encoding="utf-8"
    )
    if done.returncode != 0:
        return f"{path.name}: {done.stderr.strip()[:300]}"
    return None


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--name", default="dev", help="集名，决定输出目录")
    parser.add_argument("--seed", type=int, default=20261216)
    parser.add_argument("--per-group", type=int, default=20)
    parser.add_argument(
        "--per-rosette", type=int, default=10, help="每个旋转次数几张，C、D 各半"
    )
    parser.add_argument("--per-frieze", type=int, default=0, help="每个带饰群几张")
    parser.add_argument("--jobs", type=int, default=8)
    args = parser.parse_args(argv)

    out = ROOT / "var" / "eval" / "e1" / args.name
    out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)
    labels, jobs = [], []

    for group in GROUPS:
        for k in range(args.per_group):
            wid = f"{group}-{k:02d}"
            spec = wallpaper(rng, group, wid)
            path = out / f"{wid}.json"
            path.write_text(
                json.dumps(spec, ensure_ascii=False, indent=1), "utf-8", newline="\n"
            )
            jobs.append((path, f"{REGION_MM}x{REGION_MM}", PX / (REGION_MM / 25.4)))
            labels.append(
                {
                    "id": wid,
                    "composition": "wallpaper",
                    "group": group,
                    "order": ORDER[group],
                }
            )

    for n in range(2, 9):
        for k in range(args.per_rosette):
            group = f"{'C' if k % 2 == 0 else 'D'}{n}"
            wid = f"{group.lower()}-{k:02d}"
            spec = rosette(rng, group, wid)
            path = out / f"{wid}.json"
            path.write_text(
                json.dumps(spec, ensure_ascii=False, indent=1), "utf-8", newline="\n"
            )
            jobs.append((path, None, PX / (spec["repeat"]["w"] / 25.4)))
            labels.append(
                {"id": wid, "composition": "rosette", "group": group, "order": n}
            )

    # 带饰只沿横向重复，渲染区域高度恰好一个花回。单独加前缀以区分同名壁纸群。
    for group in FRIEZES:
        for k in range(args.per_frieze):
            wid = f"band-{group}-{k:02d}"
            spec = wallpaper(rng, "p1", wid)
            spec["name"] = f"合成带饰 {group}"
            spec["layers"][1].update(type="frieze", group=group)
            path = out / f"{wid}.json"
            path.write_text(
                json.dumps(spec, ensure_ascii=False, indent=1), "utf-8", newline="\n"
            )
            region = f"{REGION_MM}x{spec['repeat']['h']}"
            jobs.append((path, region, PX / (REGION_MM / 25.4)))
            labels.append(
                {
                    "id": wid,
                    "composition": "frieze",
                    "group": group,
                    "order": 2 if group.startswith("p2") else 1,
                }
            )

    with ThreadPoolExecutor(args.jobs) as pool:
        errors = [e for e in pool.map(render, jobs) if e]
    for e in errors:
        print(e, file=sys.stderr)
    (out / "labels.json").write_text(
        json.dumps(labels, ensure_ascii=False, indent=1), "utf-8", newline="\n"
    )
    print(f"{len(jobs) - len(errors)}/{len(jobs)} 张渲染完成，在 {out}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
