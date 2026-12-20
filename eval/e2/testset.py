"""E2 正式测试集：按清单下载原图，并检查来源、许可、隔离和重复样本。

用法（仓库根目录）：
    uv run --project services/vision python eval/e2/testset.py --download   # 补下缺图，首次登记摘要
    uv run --project services/vision python eval/e2/testset.py              # 离线检查

清单是 `eval/e2/testset.jsonl`，一行一张。原图写到 `var/eval/e2/testset/images/`，不进仓库。
已登记 SHA-256 的图片重新下载后摘要不一致时报错，不覆盖本机文件。

检查项：
- 字段齐全，许可为 CC0，编号、图片地址、摘要在清单内不重复。
- 编号不在检索库 `data/refs/manifest.jsonl`、F2 精选图 `eval/e2/curated.json`
  和 E3 候选 `eval/e3/candidates.jsonl` 中。E3 清单缺失时需用 `--e3` 指定，否则报错。
- 本机图片的 SHA-256 与清单一致，且不与检索库、E3 和精选图的任一张原图字节相同。
- 宽高比相差不到 10%、且 64 位差值哈希（dHash）汉明距离不超过 `--near` 的图片对列为疑似重复，
  需人工看图判断。纹理图的 dHash 容易相近，单看哈希误报多，所以加上宽高比条件。
  摘要和哈希都查不出同一物件换角度、换批次重拍的照片，选图时仍需看图核对。
"""

import argparse
import hashlib
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
TESTSET = ROOT / "eval" / "e2" / "testset.jsonl"
CURATED = ROOT / "eval" / "e2" / "curated.json"
REFS = ROOT / "data" / "refs" / "manifest.jsonl"
E3 = ROOT / "eval" / "e3" / "candidates.jsonl"
IMAGES = ROOT / "var" / "eval" / "e2" / "testset" / "images"
USER_AGENT = "WenAIssance/0.1 (student hackathon; evaluation images)"
REQUIRED = (
    "id",
    "accession",
    "title",
    "holder",
    "culture",
    "period",
    "url",
    "metadata_url",
    "image_url",
    "license",
    "image_file",
)
NEAR = 6  # dHash 汉明距离阈值，64 位里不超过 6 位不同视为疑似重复
ASPECT = 0.1  # 宽高比的对数差上限，约 10%


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def write_jsonl(path: Path, records: Iterable[dict]) -> None:
    """整份回写，先写临时文件再替换。"""
    tmp = path.with_suffix(".jsonl.tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as out:
        for rec in records:
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
    tmp.replace(path)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def dhash(data: bytes) -> tuple[int, float] | None:
    """64 位差值哈希和宽高比的对数。灰度缩到 9×8，比较左右相邻像素。解码失败返回 None。"""
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None:
        return None
    small = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA).astype(np.int16)
    bits = (small[:, 1:] > small[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2), math.log(
        img.shape[1] / img.shape[0]
    )


def distance(a: tuple[int, float], b: tuple[int, float]) -> int | None:
    """宽高比相近时返回哈希的汉明距离，否则返回 None。"""
    if abs(a[1] - b[1]) > ASPECT:
        return None
    return (a[0] ^ b[0]).bit_count()


class RateLimiter:
    """相邻两次请求至少间隔 1/rate 秒。各馆接口和图片合计每秒不超过 5 次。"""

    def __init__(self, rate: float = 4, clock=time.monotonic, sleep=time.sleep):
        if not 0 < rate <= 5:
            raise ValueError("请求频率必须在 0 到 5 次每秒之间")
        self.interval, self.clock, self.sleep = 1 / rate, clock, sleep
        self.last: float | None = None

    def wait(self) -> None:
        now = self.clock()
        if self.last is not None and now - self.last < self.interval:
            self.sleep(self.interval - (now - self.last))
        self.last = self.clock()


def http_get(url: str) -> bytes:
    parts = urllib.parse.urlsplit(url)
    path = urllib.parse.quote(parts.path, safe="/%:@!$&'()*+,;=-._~")
    req = urllib.request.Request(
        urllib.parse.urlunsplit(parts._replace(path=path)),
        headers={"User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def fetch(
    url: str,
    limiter: RateLimiter,
    get: Callable[[str], bytes] = http_get,
    retries: int = 4,
) -> bytes:
    """限速下载；429、5xx 和网络错误退避重试，其余错误直接抛出。"""
    for attempt in range(retries + 1):
        limiter.wait()
        try:
            return get(url)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 and exc.code < 500 or attempt == retries:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == retries:
                raise
        limiter.sleep(min(2**attempt, 30))
    raise AssertionError("unreachable")


def local_path(rec: dict) -> Path:
    return ROOT / rec["image_file"]


def download(
    records: list[dict],
    limiter: RateLimiter,
    get: Callable[[str], bytes] = http_get,
) -> tuple[int, list[str]]:
    """补下缺图。首次下载时登记摘要、尺寸和时间。返回 (下载数, 错误)。"""
    count, errors = 0, []
    for rec in records:
        path = local_path(rec)
        if path.exists():
            continue
        try:
            data = fetch(rec["image_url"], limiter, get)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            errors.append(f"{rec['id']}：下载失败 {exc}")
            continue
        digest = sha256(data)
        if rec.get("sha256") and rec["sha256"] != digest:
            errors.append(
                f"{rec['id']}：下载内容的摘要与清单不一致，馆方可能更换了图片，"
                "先核对原件及许可再更新清单"
            )
            continue
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            errors.append(f"{rec['id']}：下载内容无法解码")
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        count += 1
        if not rec.get("sha256"):
            rec["sha256"] = digest
            rec["width"], rec["height"] = int(img.shape[1]), int(img.shape[0])
            rec["downloaded_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    return count, errors


GROUPS = ("检索库", "F2 精选图", "E3 候选")


def excluded_ids(e3: Path | None) -> dict[str, list[str]]:
    """需要排除的编号及其所属集合。精选图本身也在检索库里，会同时记两个集合。"""
    out: dict[str, list[str]] = {}
    ids = [(rec["id"], "检索库") for rec in read_jsonl(REFS)]
    ids += [
        (i["id"], "F2 精选图") for i in json.loads(CURATED.read_text("utf-8"))["images"]
    ]
    if e3 is not None:
        ids += [(rec["id"], "E3 候选") for rec in read_jsonl(e3)]
    for rid, group in ids:
        out.setdefault(rid, []).append(group)
    return out


def other_images(e3: Path | None) -> list[tuple[str, Path]]:
    """参与字节和哈希比对的其他集合原图（本机存在的才算）。"""
    paths: list[tuple[str, Path]] = []
    for rec in read_jsonl(REFS):
        if rec.get("image_file"):
            paths.append((f"检索库 {rec['id']}", ROOT / rec["image_file"]))
    if e3 is not None:
        for rec in read_jsonl(e3):
            if rec.get("image_file"):
                paths.append((f"E3 {rec['id']}", ROOT / rec["image_file"]))
    return [(name, p) for name, p in paths if p.exists()]


def check_records(records: list[dict], exclude: dict[str, list[str]]) -> list[str]:
    """不读图片的检查：字段、许可、清单内重复、与其他集合的编号交集、框选格式。"""
    errors = []
    seen: dict[str, dict[str, str]] = {"id": {}, "image_url": {}, "sha256": {}}
    for rec in records:
        rid = rec.get("id", "?")
        missing = [k for k in REQUIRED if not rec.get(k)]
        if missing:
            errors.append(f"{rid}：缺字段 {', '.join(missing)}")
        if rec.get("license") != "CC0":
            errors.append(f"{rid}：许可不是 CC0")
        for key, table in seen.items():
            value = rec.get(key)
            if value and value in table:
                errors.append(f"{rid}：{key} 与 {table[value]} 重复")
            elif value:
                table[value] = rid
        if rid in exclude:
            errors.append(f"{rid}：编号已在{'、'.join(exclude[rid])}中")
        roi = rec.get("roi")
        if roi is not None and not (
            isinstance(roi, dict)
            and roi.get("type") in ("rect", "quad")
            and isinstance(roi.get("points"), list)
            and len(roi["points"]) == 4
        ):
            errors.append(f"{rid}：框选格式不对")
    return errors


def check_images(
    records: list[dict], others: list[tuple[str, Path]], near: int
) -> tuple[list[str], list[str], int]:
    """读图片的检查。返回 (错误, 疑似重复, 本机缺图数)。"""
    errors, suspects = [], []
    mine: list[tuple[str, tuple[int, float]]] = []
    missing = 0
    for rec in records:
        path = local_path(rec)
        if not path.exists():
            missing += 1
            continue
        data = path.read_bytes()
        if rec.get("sha256") and sha256(data) != rec["sha256"]:
            errors.append(f"{rec['id']}：本机图片的摘要与清单不一致")
        h = dhash(data)
        if h is None:
            errors.append(f"{rec['id']}：本机图片无法解码")
            continue
        mine.append((rec["id"], h))
    for i, (a, ha) in enumerate(mine):
        for b, hb in mine[i + 1 :]:
            if (d := distance(ha, hb)) is not None and d <= near:
                suspects.append(f"{a} 与 {b}：dHash 距离 {d}")
    digests = {rec.get("sha256"): rec["id"] for rec in records if rec.get("sha256")}
    for name, path in others:
        data = path.read_bytes()
        if (rid := digests.get(sha256(data))) is not None:
            errors.append(f"{rid}：与{name}的原图字节相同")
        h = dhash(data)
        if h is None:
            continue
        for rid, hm in mine:
            if (d := distance(h, hm)) is not None and d <= near:
                suspects.append(f"{rid} 与{name}：dHash 距离 {d}")
    return errors, suspects, missing


def load_samples(name: str) -> list[dict]:
    """评测和标注用的样本：编号、本机原图、框选、出处。

    `f2` 是 `curated.json` 的精选图（图片来自检索库清单），`e2` 是正式测试集。
    """
    keys = ("id", "title", "period", "holder", "license", "url")
    if name == "f2":
        refs = {rec["id"]: rec for rec in read_jsonl(REFS)}
        items = json.loads(CURATED.read_text("utf-8"))["images"]
        out = []
        for item in items:
            rec = refs.get(item["id"], {})
            out.append(
                {
                    "id": item["id"],
                    "title": rec.get("title", ""),
                    "path": ROOT / rec["image_file"] if rec.get("image_file") else None,
                    "sha256": rec.get("sha256"),
                    "roi": item.get("roi"),
                    "source": {k: rec[k] for k in keys if rec.get(k)},
                }
            )
        return out
    if name == "e2":
        return [
            {
                "id": rec["id"],
                "title": rec["title"],
                "path": local_path(rec),
                # E2 必须有已登记的摘要。只有 F2 检索库允许未登记（None）。
                "sha256": rec.get("sha256") or "",
                "roi": rec.get("roi"),
                "source": {k: rec[k] for k in keys if rec.get(k)},
            }
            for rec in read_jsonl(TESTSET)
        ]
    raise ValueError(f"未知的样本集：{name}")


def read_sample(sample: dict) -> bytes:
    """只读一次，标注与计分使用校验过的同一份字节。"""
    path = sample["path"]
    if path is None or not path.is_file():
        raise ValueError("本机缺图")
    data = path.read_bytes()
    expected = sample["sha256"]
    if expected is not None and sha256(data) != expected:
        raise ValueError("清单缺少 SHA-256 或本机原图与登记摘要不一致")
    return data


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--download", action="store_true", help="补下本机缺的原图")
    parser.add_argument(
        "--e3", type=Path, help="E3 候选清单，默认 eval/e3/candidates.jsonl"
    )
    parser.add_argument("--near", type=int, default=NEAR, help="疑似重复的 dHash 距离")
    args = parser.parse_args(argv)

    e3 = args.e3 or (E3 if E3.exists() else None)
    if e3 is None:
        print("找不到 E3 候选清单 eval/e3/candidates.jsonl，请用 --e3 指定。")
        return 1
    records = read_jsonl(TESTSET)
    errors: list[str] = []
    if args.download:
        count, errs = download(records, RateLimiter())
        errors += errs
        write_jsonl(TESTSET, records)
        print(f"下载 {count} 张，写入 {IMAGES.relative_to(ROOT).as_posix()}/")
    exclude = excluded_ids(e3)
    errors += check_records(records, exclude)
    groups = {name: sum(name in v for v in exclude.values()) for name in GROUPS}
    others = other_images(e3)
    img_errors, suspects, missing = check_images(records, others, args.near)
    errors += img_errors

    print(f"清单 {len(records)} 张，本机缺图 {missing} 张")
    print("编号隔离：" + "、".join(f"{k} {v} 个" for k, v in groups.items()))
    print(f"字节与哈希比对：本机其他集合原图 {len(others)} 张")
    for s in suspects:
        print(f"疑似重复：{s}")
    for e in errors:
        print(f"错误：{e}")
    if missing:
        print("先运行 --download 补齐原图，再做完整检查。")
    ok = not errors and not missing
    print("检查通过" if ok else "检查未通过")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
