"""纹谱草稿检查（12/15 M1 验收项）：精选图解纹后，草稿要过 `pnpm wenpu check`，渲染出的花回与循环单元图逐像素相似度不低于 0.95。

用法（仓库根目录）：
    uv run --project services/vision python eval/e2/draft.py
    uv run --project services/vision python eval/e2/draft.py --whole   # 忽略框选

每张图把草稿和循环单元图写到 `var/eval/e2/drafts/`，草稿里的 `/files/` 地址改成同目录的相对路径，
再调用纹谱命令行：`check <草稿> --json` 取诊断，`render <草稿> --png --dpi <每毫米像素×25.4>` 出一个花回。
花回与循环单元同尺寸时逐像素比较：
- 相似度 = 1 − 平均绝对差 / 255（RGB 三通道），验收看这一项
- 吻合像素占比 = 三通道差都不超过 16 的像素比例，仅供参考
无晶格时另记工作图兜底结果。所有图都通过且至少有一个循环单元时退出码为 0。
"""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

# 直接运行脚本时也按包名加载，避免与 E1 的 run.py 混用。
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from eval.e2 import run as e2  # noqa: E402
from app.vision.imageio import ImageError, decode  # noqa: E402

ROOT = e2.ROOT
OUT = e2.OUT / "drafts"
CLI = ROOT / "packages" / "wenpu" / "src" / "cli.ts"
THRESHOLD = 0.95
TOLERANCE = 16


def compare(rendered: np.ndarray, cell: np.ndarray) -> dict:
    if rendered.shape != cell.shape:
        return {"same_size": False}
    diff = np.abs(rendered.astype(np.int16) - cell.astype(np.int16))
    return {
        "same_size": True,
        "similarity": 1 - float(diff.mean()) / 255,
        "match": float((diff.max(axis=2) <= TOLERANCE).mean()),
    }


def wenpu(*args: str) -> subprocess.CompletedProcess:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("找不到 node，请先安装 Node 24")
    return subprocess.run(
        [node, str(CLI), *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


def localize(draft: dict, files_dir: Path, out_dir: Path, stem: str) -> dict:
    """把栅格母题的 /files/ 地址复制到草稿旁边，改成相对路径，命令行才能读到图。"""
    draft = json.loads(json.dumps(draft))
    for key, motif in draft["motifs"].items():
        href = motif.get("href", "")
        if motif.get("kind") == "raster" and href.startswith("/files/"):
            name = f"{stem}-{key}{Path(href).suffix}"
            shutil.copyfile(files_dir / href.removeprefix("/files/"), out_dir / name)
            motif["href"] = name
    return draft


def check_one(an: dict, files_dir: Path, num: str) -> dict:
    draft = localize(an["wenpu_draft"], files_dir, OUT, num)
    path = OUT / f"{num}.json"
    path.write_text(
        json.dumps(draft, ensure_ascii=False, indent=2), "utf-8", newline="\n"
    )

    checked = wenpu("check", str(path), "--json")
    try:
        diagnostics = json.loads(checked.stdout)
    except json.JSONDecodeError:
        diagnostics = [{"level": "error", "rule": "cli", "message": checked.stderr}]
    errors = [d for d in diagnostics if d.get("level") == "error"]

    ppm = an["px_per_mm"] or (an["cell"] or an["image"])["width"] / draft["repeat"]["w"]
    tile = OUT / f"{num}-tile.png"
    rendered = wenpu(
        "render", str(path), "--png", "--dpi", f"{ppm * 25.4:g}", "--out", str(tile)
    )
    if rendered.returncode != 0:
        return {"diagnostics": diagnostics, "errors": errors, "render": rendered.stderr}

    ref = files_dir / (
        an["cell"]["image"] if an["cell"] else f"/files/work/{an['id']}.png"
    ).removeprefix("/files/")
    # 由 pathlib 读字节，避免 Windows 上 OpenCV 无法打开中文路径。
    tile_img, ref_img = decode(tile.read_bytes()), decode(ref.read_bytes())
    result = compare(tile_img, ref_img)
    result["sizes"] = [list(tile_img.shape[1::-1]), list(ref_img.shape[1::-1])]
    return {"diagnostics": diagnostics, "errors": errors, **result}


def evaluate(
    client: TestClient, item: dict, rec: dict, files_dir: Path, whole: bool
) -> dict:
    """每个样本保留一条记录，包括解纹失败或配图缺失的样本。"""
    row = {"id": item["id"], "ref_kind": None, "passed": False}
    form = {"source": json.dumps(e2._source(rec), ensure_ascii=False)}
    if not whole and item.get("roi"):
        form["roi"] = json.dumps(item["roi"])
    try:
        data = (ROOT / rec["image_file"]).read_bytes()
        resp = client.post(
            "/api/analyze", files={"file": ("img.jpg", data, "image/jpeg")}, data=form
        )
        if resp.status_code != 200:
            return {
                **row,
                "http_status": resp.status_code,
                "error": f"解纹失败 HTTP {resp.status_code}",
            }
        an = resp.json()
        row["ref_kind"] = "cell" if an["cell"] else "work"
        row.update(check_one(an, files_dir, item["id"].split(":")[1]))
    except (OSError, ImageError) as exc:
        return {**row, "error": str(exc)}

    row["passed"] = (
        not row["errors"]
        and row.get("same_size") is True
        and row["similarity"] >= THRESHOLD
    )
    return row


def print_report(report: list[dict]) -> bool:
    print("| 编号 | 检查器诊断 | 对比基准 | 相似度 | 吻合像素 | 通过 |")
    print("|---|---|---|---:|---:|---|")
    labels = {"cell": "循环单元", "work": "工作图兜底"}
    for row in report:
        num = row["id"].split(":")[1]
        kind = labels.get(row["ref_kind"], "—")
        if "error" in row:
            print(f"| {num} | {row['error']} | {kind} | | | 否 |")
            continue
        diag = "、".join(d["rule"] for d in row["diagnostics"]) or "无"
        size = "×".join(map(str, row["sizes"][1])) if "sizes" in row else "渲染失败"
        if row.get("same_size") is False:
            size += f"（花回 {'×'.join(map(str, row['sizes'][0]))}）"
        sim = f"{row['similarity']:.4f}" if "similarity" in row else ""
        if sim == f"{THRESHOLD:.4f}" and row["similarity"] < THRESHOLD:
            sim = f"<{sim}"
        match = f"{row['match']:.4f}" if "match" in row else ""
        print(
            f"| {num} | {len(row['errors'])} 错误 · {diag} | {kind} {size} | "
            f"{sim} | {match} | {'是' if row['passed'] else '否'} |"
        )

    checked = sum(row.get("errors") == [] for row in report)
    print(f"\n草稿检查无错误级诊断 {checked}/{len(report)}")
    for kind, label in labels.items():
        group = [row for row in report if row["ref_kind"] == kind]
        print(f"{label} {sum(row['passed'] for row in group)}/{len(group)}")
    if not any(row["ref_kind"] == "cell" for row in report):
        print("未检出循环单元，无法验收花回还原。")
        return False
    return all(row["passed"] for row in report)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--whole", action="store_true", help="忽略框选，用整图")
    args = parser.parse_args(argv)

    curated = json.loads((ROOT / "eval" / "e2" / "curated.json").read_text("utf-8"))
    manifest = e2.load_manifest()
    missing = e2.missing_images(curated, manifest)
    if missing:
        ids = " ".join(m.split(":", 1)[1] for m in missing)
        print(f"本机缺 {len(missing)} 张精选图。先在仓库根目录运行：")
        print(f"  uv run data/refs/fetch-met.py --ids {ids}")
        return 1

    OUT.mkdir(parents=True, exist_ok=True)
    settings = e2.Settings(var_dir=e2.OUT / "service")
    with TestClient(e2.create_app(settings), raise_server_exceptions=False) as client:
        report = [
            evaluate(client, item, manifest[item["id"]], settings.files_dir, args.whole)
            for item in curated["images"]
        ]

    (OUT / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), "utf-8", newline="\n"
    )
    passed = print_report(report)
    print(f"草稿和渲染图在 {OUT}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
