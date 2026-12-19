"""把两套原有复核材料打成离线网页。只分发题目和馆方资料，不携带已有答案。"""

import argparse
import hashlib
import json
import shutil
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

import cv2
import numpy as np

import samples

ROOT = samples.ROOT
HERE = samples.HERE / "guide"
OUT = ROOT / "var/eval/guide"
UI = ROOT / "packages/ui"


def lattice_rows(folder, name):
    # 复用 label.py 输出的工作图和原像素尺寸，旧包里可能已有的 labels 不进入新包。
    page = (folder / "index.html").read_text("utf-8")
    line = next(s for s in page.splitlines() if s.startswith("const DATA = "))
    data = json.loads(line.removeprefix("const DATA = ").removesuffix(";"))
    if data["set"] != name or len(data["items"]) != {"e2": 50, "f2": 20}[name]:
        raise ValueError(f"{name} 工作图不完整，请用 label.py 重新生成")
    result = []
    for item in data["items"]:
        key = item["id"]
        file = f"work/{key.replace(':', '-')}.png"
        if item["img"] != file or Path(file).parent != Path("work"):
            raise ValueError(f"{key} 工作图路径异常")
        path = folder / file
        raw = path.read_bytes()
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_UNCHANGED)
        if img is None or list(img.shape[:2][::-1]) != item["work"]:
            raise ValueError(f"{key} 工作图像素尺寸不符")
        result.append(({k: item[k] for k in ("id", "work", "title", "url")}, path))
    return result


def motif_rows(*, supplement=False, download=False):
    rows = samples.read_lines(samples.HERE / "candidates.jsonl")
    labels = samples.taxonomy(samples.knowledge_base())
    refs = samples.read_lines(ROOT / "data/refs/manifest.jsonl")
    dev = json.loads((ROOT / "eval/e2/curated.json").read_bytes())["images"]
    dev_ids = {r["id"] for r in dev}
    samples.validate(rows, refs, dev_ids, labels)
    if supplement:
        # 只在校验时合看两份清单。分批、签名和打包均只用补采图。
        extra = samples.read_lines(samples.HERE / "supplement.jsonl")
        if not extra:
            raise ValueError("补采清单为空")
        testset = ROOT / "eval/e2/testset.jsonl"
        if testset.exists():
            e2 = samples.read_lines(testset)
            if {r["sha256"] for r in e2} & {r["sha256"] for r in extra}:
                raise ValueError("补采图与 E2 测试图摘要重复")
            refs.extend(e2)
        samples.validate(rows + extra, refs, dev_ids, labels)
        rows = extra
    checked = supplement or download
    if checked:
        samples.check_images(rows, refs, download)
    result = []
    for item in samples.priority_order(rows):
        path = ROOT / item["image_file"]
        if not checked:
            samples.verify(item, path.read_bytes())
        record = {
            k: item[k]
            for k in ("id", "title", "holder", "url", "accession", "culture", "period")
        }
        record.update(
            excerpt=item.get("excerpt", ""), work=[item["width"], item["height"]]
        )
        result.append((record, path))
    return result, {k: v["name"] for k, v in labels.items()}


def build(groups, names, folder=OUT, *, supplement=False):
    """按白名单拷贝图片，不扫描输出目录，防止收进已导出的个人进度。"""
    folder.mkdir(parents=True, exist_ok=True)
    catalog = {}
    e3_only = set(groups) == {"e3"}
    if supplement and not e3_only:
        raise ValueError("补采包只能包含 E3")
    for key, pairs in groups.items():
        records = []
        stamp = hashlib.sha256()
        for row, path in pairs:
            target = folder / key / path.name
            if not e3_only:
                target.parent.mkdir(exist_ok=True)
                shutil.copyfile(path, target)
            rec = {**row, "img": target.relative_to(folder).as_posix()}
            if not rec["url"].startswith("https://"):
                raise ValueError(f"{rec['id']} 馆藏链接不合法")
            records.append(rec)
            stamp.update(json.dumps(rec, sort_keys=True).encode())
            stamp.update(hashlib.sha256(path.read_bytes()).digest())
        if len({r["id"] for r in records}) != len(records):
            raise ValueError(f"{key} 编号重复")
        if key == "e3":
            stamp.update(json.dumps(names, sort_keys=True).encode())
        catalog[key] = {"rows": records, "batch": stamp.hexdigest()[:20]}

    theme = (
        (UI / "theme.css")
        .read_text("utf-8")
        .replace('@import "./controls.css";', (UI / "controls.css").read_text("utf-8"))
    )
    template = (HERE / "index.html").read_text("utf-8")
    template = template.replace(
        "/* UI */", theme + (HERE / "page.css").read_text("utf-8")
    )
    script = "\n".join(
        (HERE / name).read_text("utf-8") for name in ("storage.js", "app.js")
    )
    template = template.replace("/* APP */", script)
    for filename, sets in [
        ("label-guide", list(groups)),
        ("label-e3", ["e3"]),
        ("label-e2-f2", ["e2", "f2"]),
    ]:
        # 单独生成识纹包时，保留原有整套页面及其浏览器进度。
        if e3_only and filename != "label-e3":
            continue
        payload = {
            "sets": {k: catalog[k] for k in sets},
            "names": names if "e3" in sets else {},
        }
        if supplement:
            filename = "label-e3-supplement"
            payload["supplement"] = True
        content = json.dumps(payload, ensure_ascii=False).replace("<", "\\u003c")
        page = template.replace("/* DATA */", content)
        if filename == "label-guide":
            (folder / "index.html").write_text(page, encoding="utf-8", newline="\n")
        with ZipFile(
            folder / f"{filename}.zip", "w", compression=ZIP_STORED
        ) as archive:
            archive.writestr("index.html", page)
            for key in sets:
                for row, (_, path) in zip(
                    catalog[key]["rows"], groups[key], strict=True
                ):
                    archive.write(path, row["img"])
        print(filename, sum(len(catalog[k]["rows"]) for k in sets), "张")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--e3-only", action="store_true", help="只生成识纹压缩包，无需 E2 和 F2 工作图"
    )
    mode.add_argument(
        "--supplement", action="store_true", help="单独生成 E3 补采预审包"
    )
    parser.add_argument(
        "--download", action="store_true", help="从馆方下载本批缺失的 E3 图"
    )
    args = parser.parse_args()
    motifs, names = motif_rows(supplement=args.supplement, download=args.download)
    groups = {"e3": motifs}
    if not (args.e3_only or args.supplement):
        base = ROOT / "var/eval/e2/label"
        for key in ("e2", "f2"):
            groups[key] = lattice_rows(base / key, key)
    build(groups, names, supplement=args.supplement)
    if args.supplement:
        print(OUT / "label-e3-supplement.zip")
    else:
        print(OUT / ("label-e3.zip" if args.e3_only else "index.html"))


if __name__ == "__main__":
    main()
