"""获取、核对独立的 E3 候选图。候选标签不能作为评测答案。"""

import argparse
import csv
import hashlib
import json
import re
import sys
import time
from collections import Counter
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

import cv2
import httpx
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUTPUT = ROOT / "var/eval/e3"
REVIEW_FIELDS = ("id", "reviewer", "label_id", "region", "evidence", "decision")
sys.path.insert(0, str(ROOT / "services/vision"))

from app.routers.kb import knowledge_base  # noqa: E402
from app.vision.recognition import taxonomy  # noqa: E402

SOURCES = {
    "met": (
        "images.metmuseum.org",
        "https://www.metmuseum.org/art/collection/search/{}",
        "https://collectionapi.metmuseum.org/public/collection/v1/objects/{}",
    ),
    "cma": (
        "openaccess-cdn.clevelandart.org",
        "https://clevelandart.org/art/{}",
        "https://openaccess-api.clevelandart.org/api/artworks/{}",
    ),
    "aic": (
        "www.artic.edu",
        "https://www.artic.edu/artworks/{}",
        "https://api.artic.edu/api/v1/artworks/{}",
    ),
}


def read_lines(path):
    return [json.loads(line) for line in path.read_text("utf-8").splitlines()]


def validate(rows, references, dev_ids, labels):
    """先检查编号和来源，再下载。只允许写到按馆藏编号约定的路径。"""
    ids = {r["id"] for r in references} | set(dev_ids)
    urls = {r["image_url"] for r in references}
    hashes = set()
    counts = Counter()
    for row in rows:
        key = row["id"]
        if not re.fullmatch(r"(met|cma|aic):[1-9][0-9]*", key):
            raise ValueError(f"非法馆藏编号 {key}")
        if key in ids or row["image_url"] in urls or row["sha256"] in hashes:
            raise ValueError(f"{key} 与检索库、开发集或其他候选重复")
        ids.add(key)
        urls.add(row["image_url"])
        hashes.add(row["sha256"])
        museum, number = key.split(":")
        host, page, api = SOURCES[museum]
        image = urlsplit(row["image_url"])
        if (
            row["license"] != "CC0"
            or image.scheme != "https"
            or image.netloc != host
            or row["url"]
            != page.format(row["accession"] if museum == "cma" else number)
            or row["metadata_url"] != api.format(number)
            or row["image_file"] != f"var/eval/e3/images/{key.replace(':', '-')}.jpg"
            or not re.fullmatch("[0-9a-f]{64}", row["sha256"])
        ):
            raise ValueError(f"{key} 许可、图片地址、路径或摘要有误")
        label = row["suggested_label"]
        if (
            label not in labels
            or row["status"] != "draft"
            or row["basis"] not in ("title", "description", "visual")
            or not all(
                row[k]
                for k in (
                    "title",
                    "holder",
                    "accession",
                    "medium",
                    "period",
                    "culture",
                    "downloaded_at",
                )
            )
            or (row["basis"] == "description" and not row.get("excerpt"))
            or (row["basis"] == "visual" and not row.get("note"))
        ):
            raise ValueError(f"{key} 缺少来源或候选依据")
        counts[label] += 1
    if not 150 <= len(rows) <= 200 or set(counts) != set(labels) or len(labels) != 24:
        raise ValueError(
            f"要求 150 至 200 张、24 类候选，实际 {len(rows)} 张、{len(counts)} 类"
        )
    return counts


def verify(row, raw):
    key = row["id"]
    if hashlib.sha256(raw).hexdigest() != row["sha256"]:
        raise ValueError(f"{key} 文件摘要不符，请核对馆方是否更换图片")
    photo = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if photo is None or photo.shape[:2] != (row["height"], row["width"]):
        raise ValueError(f"{key} 解码失败或尺寸不符")


def fetch(client, url):
    for attempt in range(3):
        time.sleep((0.3, 2, 5)[attempt])
        try:
            response = client.get(url)
            response.raise_for_status()
            return response.content
        except httpx.HTTPStatusError as exc:
            if attempt == 2 or exc.response.status_code not in (
                408,
                429,
                500,
                502,
                503,
                504,
            ):
                raise
        except httpx.TransportError:
            if attempt == 2:
                raise


def check_images(rows, references, download):
    hashes = {r["sha256"]: r["id"] for r in rows}
    checked = 0
    for ref in references:
        path = ROOT / ref["image_file"]
        if path.is_file():
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if digest in hashes:
                raise ValueError(f"{hashes[digest]} 与检索图 {ref['id']} 字节相同")
            checked += 1
    print(f"检索原图摘要已比对 {checked}/{len(references)} 张")
    failed = []
    with httpx.Client(
        timeout=35, headers={"User-Agent": "WenAIssance/0.1 (CC0 research)"}
    ) as client:
        for row in rows:
            path = ROOT / row["image_file"]
            try:
                if not path.exists() and download:
                    raw = fetch(client, row["image_url"])
                    verify(row, raw)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(raw)
                else:
                    verify(row, path.read_bytes())
            except (OSError, ValueError, httpx.HTTPError) as exc:
                failed.append(f"{row['id']} {exc}")
    if failed:
        raise ValueError(
            f"{len(failed)} 张未通过，缺图可用 --download 续传\n"
            + "\n".join(failed[:8])
        )
    print(f"候选图摘要、解码和尺寸均通过，共 {len(rows)} 张")


def priority_order(rows):
    """先按候选类别轮流取图，再在两批内各自打散。分批不使用任何模型评测结果。"""

    def digest(row):
        return hashlib.sha256(row["id"].encode()).digest()

    seen = Counter()
    rounds = []
    for row in sorted(rows, key=digest):
        key = row["suggested_label"]
        rounds.append((seen[key], digest(row), row))
        seen[key] += 1
    order = [row for _, _, row in sorted(rounds)]
    return sorted(order[:150], key=digest) + sorted(order[150:], key=digest)


def review_files(rows, labels, folder, *, priority=False):
    """按编号打散同类图。复核页和两张空表都不预填 AI 建议。"""
    folder.mkdir(parents=True, exist_ok=True)
    order = sorted(rows, key=lambda r: r["id"])
    for name in ("review-1.csv", "review-2.csv"):
        path = folder / name
        if path.exists():
            with path.open(encoding="utf-8-sig", newline="") as stream:
                if [r["id"] for r in csv.DictReader(stream)] != [
                    r["id"] for r in order
                ]:
                    raise ValueError(f"{path} 与本批次编号或顺序不符，请先另存旧表")
            continue
        with path.open("x", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerow(REVIEW_FIELDS)
            writer.writerows([r["id"], "", "", "", "", ""] for r in order)
    cards = []
    for index, row in enumerate(priority_order(rows) if priority else order, 1):
        image = "images/" + Path(row["image_file"]).name
        excerpt = (
            f"<p>馆方说明摘录「{escape(row['excerpt'])}」</p>"
            if row.get("excerpt")
            else ""
        )
        cards.append(
            f'<article data-id="{row["id"]}"><a href="{image}" target="_blank" rel="noopener"><img loading="lazy" src="{image}" alt="{row["id"]}"></a>'
            f"<h2>{index:03} · {row['id']}</h2><p>{escape(row['title'])}</p>"
            f"<small>{escape(row['culture'])} · {escape(row['period'])}</small>{excerpt}"
            f"<p>{escape(row['holder'])} · {escape(row['accession'])}</p>"
            f'<p><a href="{escape(row["url"])}" target="_blank" rel="noopener">馆藏原页</a> · '
            f'<a href="{escape(row["metadata_url"])}" target="_blank" rel="noopener">馆方记录</a> · CC0</p></article>'
        )
    names = "　".join(
        f"{escape(v['name'])} ({escape(k)})" for k, v in sorted(labels.items())
    )
    options = "".join(
        f'<option value="{escape(k)}">{escape(v["name"])} · {escape(k)}</option>'
        for k, v in sorted(labels.items())
    )
    # 图片或分类表有变化时，不能自动套用上一次的复核记录。
    batch = hashlib.sha256(
        json.dumps([[(r["id"], r["sha256"]) for r in order], sorted(labels)]).encode()
    ).hexdigest()
    script = (HERE / "review.js").read_text("utf-8")
    page = f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>纹艺复兴 · E3 独立复核</title>
<style>
body {{margin:auto;max-width:1300px;padding:1.5rem;background:#f6f4ed;color:#263831;font:16px/1.6 system-ui}}
main {{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:1rem}}
article,details {{background:white;padding:1rem;border:1px solid #dedad2;border-radius:10px;overflow-wrap:anywhere}}
img {{width:100%;height:280px;object-fit:contain;background:#f7f7f7}}
h2 {{font-size:1.05rem}} a {{color:#853d2d}} details {{margin-bottom:1rem}} summary {{cursor:pointer}}
form,nav {{display:flex;align-items:center;flex-wrap:wrap;gap:.7rem;margin-bottom:1rem}}
input,textarea,select,button {{box-sizing:border-box;font:inherit;padding:.45rem .65rem;border:1px solid #938b79;border-radius:.4rem;background:white;color:inherit}}
button {{cursor:pointer}} button:disabled {{opacity:.55;cursor:default}}
#begin,#download {{background:#853d2d;color:white}}
#editor {{background:white;padding:1rem;border:1px solid #dedad2;border-radius:10px}}
#editor label {{display:block;margin:.7rem 0 .2rem;font-weight:600}}
#editor :is(input,textarea,select) {{width:100%}}
main.reviewing {{display:block}} .reviewing img {{height:clamp(260px,49vh,600px)}}
#saved,#error {{color:#853d2d}} #count {{font-weight:700}}
#guide {{margin-bottom:1rem}} button:focus-visible {{outline:3px solid #306a72}}
@media(min-width:800px) {{section:has(.reviewing) {{display:grid;grid-template-columns:1.35fr 1fr;gap:1rem;align-items:start}}}}
@media(max-width:799px) {{body {{padding:.7rem}} h1 {{font-size:1.25rem}} .reviewing img {{height:32vh}}}}
</style>
<h1>E3 纹样复核 · {len(rows)} 张候选图</h1>
<form id="start" autocomplete="off">
<label>复核人 <input id="author" required maxlength="60" placeholder="姓名或团队账号"></label>
<button id="begin">开始或继续复核</button><span id="error" role="alert"></span>
</form>
<div id="guide">
<p>两人分别在自己的设备上独立填写。用同一浏览器打开同一文件并输入原署名可续填。建议每隔一段时间导出 CSV 备份，换设备后可继续在表格软件中填写。</p>
<details><summary>手工填表和 24 类编号</summary>
<p>也可下载空表 <a href="review-1.csv" download>复核表一</a> 或 <a href="review-2.csv" download>复核表二</a>。
结论填 keep、unsure 或 reject。保留时填写类别编号、可见位置和馆方依据，存疑或排除时写明理由。</p>{names}</details>
</div>
<section>
<main id="cards" data-batch="{batch}" data-first="{150 if priority else 0}">{"".join(cards)}</main>
<aside id="editor" hidden>
<p id="batch-note" hidden>两人先独立完成前 150 张并各自导出。若一致保留不足 150 张或缺类，再按相同顺序复核备用图。</p>
<nav><button id="prev">上一张</button><button id="next">下一张</button><button id="pending">下一张未完成</button></nav>
<label for="position">跳转到藏品</label><select id="position"></select>
<label for="decision">复核结论</label>
<select id="decision"><option value="">未判断</option><option value="keep">保留</option><option value="unsure">存疑</option><option value="reject">排除</option></select>
<label for="label_id">母题类别（保留时必填）</label>
<select id="label_id"><option value="">请选择</option>{options}</select>
<label for="region">图中位置（保留时必填）</label>
<input id="region" placeholder="说明花纹位于器物或织物的哪一处">
<label for="evidence">馆方依据或存疑、排除的原因</label>
<textarea id="evidence" rows="3" placeholder="结合馆方题名、说明和可见花纹填写"></textarea>
<p>点击图片查看原图。纹样不清、主次难分或缺少依据时请选择“存疑”。</p>
<nav><span id="count" role="status"></span><button id="download">导出进度 CSV</button></nav>
<small id="saved" role="status"></small>
</aside></section>
<footer>复核说明由 AI 生成。图片与题名来自各馆公开数据，页面未列出 AI 建议标签。</footer>
<script>{script}</script></html>
"""
    target = folder / ("priority.html" if priority else "review.html")
    target.write_text(page, encoding="utf-8", newline="\n")
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="从馆方下载缺失的原图")
    parser.add_argument(
        "--review", action="store_true", help="生成离线复核页和两份空表"
    )
    parser.add_argument(
        "--priority", action="store_true", help="生成先复核 150 张的分批页面"
    )
    args = parser.parse_args()
    rows = read_lines(HERE / "candidates.jsonl")
    references = read_lines(ROOT / "data/refs/manifest.jsonl")
    dev = json.loads((ROOT / "eval/e2/curated.json").read_bytes())["images"]
    labels = taxonomy(knowledge_base())
    counts = validate(rows, references, {r["id"] for r in dev}, labels)
    print(
        f"候选 {len(rows)} 张、{len(counts)} 类，与检索库 {len(references)} 件及精选图 {len(dev)} 件的编号交集均为 0"
    )
    print("  ".join(f"{labels[k]['name']} {counts[k]}" for k in sorted(counts)))
    check_images(rows, references, args.download)
    if args.review:
        print(review_files(rows, labels, OUTPUT))
    if args.priority:
        print(review_files(rows, labels, OUTPUT, priority=True))


if __name__ == "__main__":
    main()
