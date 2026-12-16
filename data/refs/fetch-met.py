# /// script
# requires-python = "==3.12.*"
# dependencies = []
# ///
"""从大都会博物馆开放获取接口下载中国古代织物参考图。

用法（仓库根目录）：
    uv run data/refs/fetch-met.py                 # 默认检索词，最多 1200 条
    uv run data/refs/fetch-met.py --limit 50      # 先少量试跑
    uv run data/refs/fetch-met.py --ids 69767 69766
    uv run data/refs/fetch-met.py --no-images     # 只写清单，不下图

规则（任务书 A 12/14）：
- 只收公有领域（isPublicDomain 为真）的记录，许可记为 CC0。
- 所有请求（接口和图片）合计每秒不超过 5 次，默认每秒 4 次留余量。
- 清单追加写入 data/refs/manifest.jsonl，一行一条；已有编号不重复登记，可随时中断后重跑。
- 清单进仓库、图片不进。换一台电脑时，已登记但本机缺图的记录按清单里的地址补下载
  （指定 --ids 时只补这些编号），清单不会多出重复行。
- 图片写到 var/refs/images/，不进仓库。
"""

import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from http.client import IncompleteRead
from pathlib import Path

API = "https://collectionapi.metmuseum.org/public/collection"
# 详情仍用 v1；v1 的 /search 已于 2026-10-01 停用（返回 410），检索改用分页的 v1.1。
OBJECT_API = f"{API}/v1/objects"
SEARCH_API = f"{API}/v1.1/search"
SEARCH_PAGE = 100  # 每页条数，接口上限 500
SEARCH_MAX = 10_000  # v1.1 的 offset + limit 不能超过 1 万
ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "data" / "refs" / "manifest.jsonl"
IMAGES = ROOT / "var" / "refs" / "images"
USER_AGENT = "WenAIssance/0.1 (student hackathon; reference images)"

# 12/13 实验里走通的 6 张，总是最先收。
SEEDS = [69767, 69766, 39740, 44121, 70998, 45694]
DEFAULT_QUERIES = [
    "silk",
    "brocade",
    "kesi",
    "embroidery",
    "satin",
    "damask",
    "textile",
]
ASIAN_ART = 6


class RateLimiter:
    """保证相邻两次请求至少间隔 1/rate 秒。"""

    def __init__(self, rate: float, clock=time.monotonic, sleep=time.sleep):
        if not 0 < rate <= 5:
            raise ValueError("请求频率必须在 0 到 5 次每秒之间")
        self.interval = 1 / rate
        self.clock, self.sleep = clock, sleep
        self.last: float | None = None

    def wait(self) -> None:
        now = self.clock()
        if self.last is not None and now - self.last < self.interval:
            self.sleep(self.interval - (now - self.last))
        self.last = self.clock()


def safe_url(url: str) -> str:
    """Met 的部分图片地址含空格等字符，urllib 会直接报错，先按 URL 规则转义。"""
    parts = urllib.parse.urlsplit(url)
    path = urllib.parse.quote(parts.path, safe="/%:@!$&'()*+,;=-._~")
    return urllib.parse.urlunsplit(parts._replace(path=path))


def http_get(url: str) -> bytes:
    req = urllib.request.Request(safe_url(url), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


class Fetcher:
    def __init__(self, limiter: RateLimiter, get: Callable[[str], bytes] = http_get):
        self.limiter, self.get = limiter, get

    def fetch(self, url: str, retries: int = 3, net_retries: int = 8) -> bytes | None:
        """限速请求；429 和 5xx 退避重试，404 返回 None。

        断网、DNS 失败、超时或响应被截断时重试，退避最长 60 秒，合计约 3 分钟，
        避免网络抖一下整批中断。
        """
        http_tries = net_tries = 0
        while True:
            self.limiter.wait()
            try:
                return self.get(url)
            except urllib.error.HTTPError as exc:
                if exc.code == 404:
                    return None
                if exc.code != 429 and exc.code < 500 or http_tries >= retries:
                    raise
                http_tries += 1
                wait = 2 ** (http_tries - 1)
            except (
                urllib.error.URLError,
                TimeoutError,
                ConnectionError,
                IncompleteRead,
            ):
                if net_tries >= net_retries:
                    raise
                net_tries += 1
                wait = min(2 ** (net_tries - 1), 60)
            self.limiter.sleep(wait)

    def json(self, url: str) -> dict | None:
        data = self.fetch(url)
        return json.loads(data) if data else None


def search_ids(
    fetcher: Fetcher, query: str, page_size: int = SEARCH_PAGE
) -> Iterator[int]:
    """按页检索，逐个产出编号。调用方不再取时就不再翻页，所以不会多发请求。"""
    offset = 0
    while offset < SEARCH_MAX:
        params = urllib.parse.urlencode(
            {
                "q": query,
                "hasImages": "true",
                "departmentId": ASIAN_ART,
                "geoLocation": "China",
                "offset": offset,
                "limit": min(page_size, SEARCH_MAX - offset),
            }
        )
        data = fetcher.json(f"{SEARCH_API}?{params}") or {}
        page = data.get("objectIDs") or []
        total = data.get("total") or 0
        if not page:
            return
        print(
            f"检索「{query}」第 {offset + 1}–{offset + len(page)} 条，共 {total} 条",
            flush=True,
        )
        yield from page
        offset += len(page)
        if offset >= total:
            return


def candidates(args, fetcher: Fetcher) -> Iterator[int]:
    """先种子（或 --ids），再按检索词逐页取，去重。"""
    seen: set[int] = set()
    if args.ids:
        sources: list = [args.ids]
    else:
        sources = [SEEDS, *(search_ids(fetcher, q) for q in args.queries)]
    for source in sources:
        for object_id in source:
            if object_id not in seen:
                seen.add(object_id)
                yield object_id


def accept(obj: dict) -> str | None:
    """不收时返回原因，收时返回 None。"""
    if not obj.get("isPublicDomain"):
        return "非公有领域"
    if not obj.get("primaryImage"):
        return "没有图片"
    if "china" not in (obj.get("culture") or "").lower():
        return "不是中国"
    kind = f"{obj.get('classification', '')} {obj.get('objectName', '')}".lower()
    if not any(w in kind for w in ("textile", "costume", "fragment", "panel", "robe")):
        return "不是织物"
    return None


def to_record(obj: dict, image_url: str, image_file: str | None) -> dict:
    period = " / ".join(p for p in (obj.get("period"), obj.get("objectDate")) if p)
    return {
        "id": f"met:{obj['objectID']}",
        "title": obj.get("title") or "",
        "period": period,
        "medium": obj.get("medium") or "",
        "url": obj.get("objectURL") or "",
        "image_url": image_url,
        "license": "CC0",
        "downloaded_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "holder": "The Metropolitan Museum of Art",
        "classification": obj.get("classification") or "",
        "dimensions": obj.get("dimensions") or "",
        "image_file": image_file,
    }


def load_manifest(manifest: Path) -> list[dict]:
    if not manifest.exists():
        return []
    with manifest.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_done(manifest: Path) -> set[str]:
    return {rec["id"] for rec in load_manifest(manifest)}


def image_name(rec: dict) -> str:
    """清单记录对应的本地图片文件名。"""
    if rec.get("image_file"):
        return Path(rec["image_file"]).name
    num = rec["id"].split(":", 1)[1]
    size = "web-large" if "/web-large/" in (rec.get("image_url") or "") else "original"
    return f"met-{num}-{size}.jpg"


def restore_images(
    records: list[dict], wanted: set[str] | None, fetcher: Fetcher, images: Path
) -> tuple[int, int, bool]:
    """清单已登记、本机缺图片的，按清单里的地址补下载。

    `wanted` 为 None 时检查全部记录。返回 (补下数, 失败数, 清单是否需要回写)。
    以前用 --no-images 登记、`image_file` 为空的记录，补下后填上路径。
    """
    restored = failed = 0
    changed = False
    for rec in records:
        if wanted is not None and rec["id"] not in wanted:
            continue
        name = image_name(rec)
        if (images / name).exists():
            if not rec.get("image_file"):
                rec["image_file"] = f"var/refs/images/{name}"
                changed = True
            continue
        data = fetcher.fetch(rec["image_url"]) if rec.get("image_url") else None
        if not data:
            failed += 1
            continue
        images.mkdir(parents=True, exist_ok=True)
        (images / name).write_bytes(data)
        restored += 1
        if not rec.get("image_file"):
            rec["image_file"] = f"var/refs/images/{name}"
            changed = True
    return restored, failed, changed


def write_manifest(manifest: Path, records: list[dict]) -> None:
    """整份回写，先写临时文件再替换，中途出错不会留下半份清单。"""
    tmp = manifest.with_suffix(".jsonl.tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as out:
        for rec in records:
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
    tmp.replace(manifest)


def run(
    args, fetcher: Fetcher, manifest: Path = MANIFEST, images: Path = IMAGES
) -> dict:
    records = load_manifest(manifest)
    done = {rec["id"] for rec in records}
    manifest.parent.mkdir(parents=True, exist_ok=True)
    stats = {"new": 0, "skipped": 0, "restored": 0, "rejected": {}}
    if not args.no_images:
        wanted = {f"met:{i}" for i in args.ids} if args.ids else None
        restored, failed, changed = restore_images(records, wanted, fetcher, images)
        stats["restored"] = restored
        if failed:
            stats["rejected"]["补图失败"] = failed
        if changed:
            write_manifest(manifest, records)
    if args.limit <= 0:
        return stats

    with manifest.open("a", encoding="utf-8", newline="\n") as out:
        for object_id in candidates(args, fetcher):
            if f"met:{object_id}" in done:
                stats["skipped"] += 1
                continue
            obj = fetcher.json(f"{OBJECT_API}/{object_id}")
            reason = accept(obj) if obj else "记录不存在"
            if reason:
                stats["rejected"][reason] = stats["rejected"].get(reason, 0) + 1
                continue
            size = "original" if args.original else "web-large"
            image_url = (
                obj["primaryImage"]
                if args.original
                else (obj.get("primaryImageSmall") or obj["primaryImage"])
            )
            image_file = None
            if not args.no_images:
                data = fetcher.fetch(image_url)
                if not data:
                    stats["rejected"]["图片下载失败"] = (
                        stats["rejected"].get("图片下载失败", 0) + 1
                    )
                    continue
                images.mkdir(parents=True, exist_ok=True)
                name = f"met-{object_id}-{size}.jpg"
                (images / name).write_bytes(data)
                image_file = f"var/refs/images/{name}"
            out.write(
                json.dumps(to_record(obj, image_url, image_file), ensure_ascii=False)
                + "\n"
            )
            out.flush()
            done.add(f"met:{object_id}")
            stats["new"] += 1
            if stats["new"] % 25 == 0:
                print(f"已收 {stats['new']} 条", flush=True)
            if stats["new"] >= args.limit:
                break  # 立刻停，生成器不会再去翻下一页
    return stats


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="下载大都会博物馆公有领域的中国织物参考图")
    p.add_argument("--limit", type=int, default=1200, help="本次最多新收多少条")
    p.add_argument("--ids", type=int, nargs="*", help="只收这些编号")
    p.add_argument("--queries", nargs="*", default=DEFAULT_QUERIES)
    p.add_argument("--rate", type=float, default=4.0, help="每秒请求数，上限 5")
    p.add_argument(
        "--original", action="store_true", help="下原图（很大），默认下网页大图"
    )
    p.add_argument("--no-images", action="store_true", help="只写清单")
    return p.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    stats = run(args, Fetcher(RateLimiter(args.rate)))
    total = len(load_done(MANIFEST))
    print(
        f"\n新收 {stats['new']} 条，跳过已有 {stats['skipped']} 条，"
        f"补下本机缺失的图片 {stats['restored']} 张，清单共 {total} 条"
    )
    for reason, n in sorted(stats["rejected"].items(), key=lambda x: -x[1]):
        print(f"  未收：{reason} {n} 条")
    return 1 if stats["rejected"].get("补图失败") else 0


if __name__ == "__main__":
    sys.exit(main())
