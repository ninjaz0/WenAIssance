"""E2 精选图检查：逐张调用 `/api/analyze`，把前三个晶格候选叠在工作图上出图，供人工判断。

用法（仓库根目录）。缺图时会提示补齐命令：
    uv run --project services/vision python eval/e2/run.py
    uv run --project services/vision python eval/e2/run.py --whole   # 忽略框选，全部用整图

输出写到 `var/eval/e2/`（不进仓库）：
- `<编号>.png`：每个候选一栏，红线是晶格，黄、青箭头是基向量 a、b；最右是第一候选的循环单元
- `results.json`：每张图的耗时、候选和警告
终端打印一张 Markdown 表，人工判断后填进 `eval/e2/notes.md`。
"""

import argparse
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "vision"))

from fastapi.testclient import TestClient  # noqa: E402

from app.core.settings import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

OUT = ROOT / "var" / "eval" / "e2"
PANEL_H = 420
COLORS = [(40, 40, 230), (40, 160, 40), (200, 80, 40)]


def load_manifest() -> dict[str, dict]:
    path = ROOT / "data" / "refs" / "manifest.jsonl"
    return {
        rec["id"]: rec
        for rec in map(json.loads, path.read_text("utf-8").splitlines())
        if rec.get("image_file")
    }


def draw_lattice(work: np.ndarray, a, b, color) -> np.ndarray:
    """以工作图中心为原点画晶格线，线宽按图大小取。"""
    img = work.copy()
    h, w = img.shape[:2]
    a, b = np.array(a, float), np.array(b, float)
    o = np.array([w / 2, h / 2])
    reach = int(np.hypot(w, h) / max(min(np.linalg.norm(a), np.linalg.norm(b)), 1)) + 2
    thick = max(1, round(max(w, h) / 500))
    for u, v in ((a, b), (b, a)):
        for k in range(-reach, reach + 1):
            p0 = o + k * u - reach * v
            p1 = o + k * u + reach * v
            cv2.line(img, tuple(map(int, p0)), tuple(map(int, p1)), color, thick)
    for vec, c in ((a, (0, 220, 255)), (b, (255, 220, 0))):
        cv2.arrowedLine(
            img,
            tuple(map(int, o)),
            tuple(map(int, o + vec)),
            c,
            thick + 2,
            tipLength=0.2,
        )
    return img


def fit(img: np.ndarray, height: int = PANEL_H) -> np.ndarray:
    """缩到统一高度；极扁的图（错误晶格的单元）限宽，下方留白。"""
    s = min(height / img.shape[0], 2 * height / img.shape[1])
    small = cv2.resize(
        img, (max(1, round(img.shape[1] * s)), max(1, round(img.shape[0] * s)))
    )
    out = np.full((height, small.shape[1], 3), 255, np.uint8)
    out[: small.shape[0]] = small
    return out


def label(img: np.ndarray, text: str) -> np.ndarray:
    bar = np.full((28, img.shape[1], 3), 255, np.uint8)
    cv2.putText(bar, text, (4, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1)
    return np.vstack([bar, img])


def sheet(work: np.ndarray, analysis: dict, files: Path) -> np.ndarray:
    panels = []
    for i, lat in enumerate(analysis["lattices"]):
        over = draw_lattice(work, lat["a"], lat["b"], COLORS[i])
        la, lb = np.linalg.norm(lat["a"]), np.linalg.norm(lat["b"])
        text = f"#{i + 1} {lat['kind']} s={lat['score']:.2f} |a|={la:.0f} |b|={lb:.0f}"
        panels.append(label(fit(over), text))
    if analysis["cell"]:
        rel = analysis["cell"]["image"].removeprefix("/files/")
        cell = cv2.imread(str(files / rel))
        if cell is not None:
            panels.append(label(fit(cell), "cell #1"))
    if not panels:
        panels.append(label(fit(work), "no lattice"))
    gap = np.full((PANEL_H + 28, 8, 3), 255, np.uint8)
    row = []
    for p in panels:
        row += [p, gap]
    return np.hstack(row[:-1])


def missing_images(curated: dict, manifest: dict[str, dict]) -> list[str]:
    """精选图里清单没登记或本机缺图片的编号。"""
    missing = []
    for item in curated["images"]:
        rec = manifest.get(item["id"])
        if rec is None or not (ROOT / rec["image_file"]).exists():
            missing.append(item["id"])
    return missing


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--whole", action="store_true", help="忽略框选，用整图")
    args = parser.parse_args(argv)

    curated = json.loads((ROOT / "eval" / "e2" / "curated.json").read_text("utf-8"))
    manifest = load_manifest()
    missing = missing_images(curated, manifest)
    if missing:
        ids = " ".join(m.split(":", 1)[1] for m in missing)
        print(
            f"本机缺 {len(missing)} 张精选图：{', '.join(missing)}。先在仓库根目录运行："
        )
        print(f"  uv run data/refs/fetch-met.py --ids {ids}")
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    settings = Settings(var_dir=OUT / "service")
    client = TestClient(create_app(settings), raise_server_exceptions=False)

    results, rows = [], []
    for item in curated["images"]:
        rec = manifest[item["id"]]
        roi = None if args.whole else item.get("roi")
        data = (ROOT / rec["image_file"]).read_bytes()
        form = {"source": json.dumps(_source(rec), ensure_ascii=False)}
        if roi:
            form["roi"] = json.dumps(roi)
        started = time.perf_counter()
        resp = client.post(
            "/api/analyze", files={"file": ("img.jpg", data, "image/jpeg")}, data=form
        )
        wall_ms = round((time.perf_counter() - started) * 1000)
        num = item["id"].split(":")[1]
        if resp.status_code != 200:
            print(f"{item['id']}：HTTP {resp.status_code} {resp.text[:200]}")
            rows.append(f"| {num} | {'框选' if roi else '整图'} | 失败 | | | |")
            continue
        an = resp.json()
        work = cv2.imread(str(settings.files_dir / "work" / f"{an['id']}.png"))
        cv2.imwrite(str(OUT / f"{num}.png"), sheet(work, an, settings.files_dir))
        results.append(
            {
                "id": item["id"],
                "title": rec["title"],
                "mode": "roi" if roi else "whole",
                "work": [an["image"]["width"], an["image"]["height"]],
                "timing_ms": an["timing_ms"],
                "wall_ms": wall_ms,
                "lattices": an["lattices"],
                "warnings": an["warnings"],
            }
        )
        cands = "；".join(
            f"{lat['kind']} {np.linalg.norm(lat['a']):.0f}×{np.linalg.norm(lat['b']):.0f}"
            f" s={lat['score']:.2f}"
            for lat in an["lattices"]
        )
        rows.append(
            f"| {num} | {'框选' if roi else '整图'} | {an['image']['width']}×"
            f"{an['image']['height']} | {wall_ms} | {len(an['lattices'])} | {cands or '无'} |"
        )

    (OUT / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), "utf-8", newline="\n"
    )
    print("| 编号 | 输入 | 工作图 | 耗时 ms | 候选数 | 候选（类型 |a|×|b| 得分） |")
    print("|---|---|---|---:|---:|---|")
    print("\n".join(rows))
    print(f"\n叠图和结果在 {OUT}")
    return 0


def _source(rec: dict) -> dict:
    """按 source 契约组装出处。字段只能是字符串，清单里为空的字段直接省略。"""
    keys = ("id", "title", "period", "holder", "license", "url")
    return {k: rec[k] for k in keys if isinstance(rec.get(k), str) and rec[k]}


if __name__ == "__main__":
    sys.exit(main())
