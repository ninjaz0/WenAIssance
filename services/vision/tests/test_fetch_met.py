"""data/refs/fetch-met.py 的离线测试：不连网，用假的 HTTP。"""

import importlib.util
import io
import json
import urllib.error
import urllib.parse
from types import SimpleNamespace

import pytest

from app.core.settings import ROOT

_spec = importlib.util.spec_from_file_location(
    "fetch_met", ROOT / "data" / "refs" / "fetch-met.py"
)
fm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fm)


class FakeClock:
    def __init__(self):
        self.t = 0.0
        self.slept = []

    def clock(self):
        return self.t

    def sleep(self, s):
        self.slept.append(s)
        self.t += s


def obj(i, pd=True, culture="China", cls="Textiles", image=True):
    return {
        "objectID": i,
        "isPublicDomain": pd,
        "title": f"Textile {i}",
        "culture": culture,
        "classification": cls,
        "objectName": "Textile fragment",
        "period": "Ming dynasty (1368–1644)",
        "objectDate": "17th century",
        "medium": "Silk",
        "objectURL": f"https://www.metmuseum.org/art/collection/search/{i}",
        "primaryImage": f"https://img/{i}.jpg" if image else "",
        "primaryImageSmall": f"https://img/small/{i}.jpg" if image else "",
    }


def fake_site(objects, search_ids):
    """模拟真接口：v1 的检索已停用回 410，v1.1 检索按 offset、limit 分页。"""
    calls = []

    def get(url):
        calls.append(url)
        if "/v1/search" in url:
            raise urllib.error.HTTPError(url, 410, "Gone", {}, io.BytesIO())
        if "/v1.1/search?" in url:
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            offset = int(q.get("offset", ["0"])[0])
            limit = min(int(q.get("limit", ["100"])[0]), 500)
            page = search_ids[offset : offset + limit]
            return json.dumps({"total": len(search_ids), "objectIDs": page}).encode()
        if "/v1/objects/" in url:
            i = int(url.rsplit("/", 1)[1])
            if i not in objects:
                raise urllib.error.HTTPError(url, 404, "nf", {}, io.BytesIO())
            return json.dumps(objects[i]).encode()
        return b"JPEG"

    return get, calls


def args(**kw):
    base = dict(
        limit=100,
        ids=None,
        queries=["silk"],
        rate=4.0,
        original=False,
        no_images=False,
    )
    return SimpleNamespace(**{**base, **kw})


def test_rate_limiter_spacing():
    c = FakeClock()
    lim = fm.RateLimiter(5, clock=c.clock, sleep=c.sleep)
    for _ in range(4):
        lim.wait()
    assert c.slept == pytest.approx([0.2, 0.2, 0.2])


def test_rate_limiter_caps_at_five():
    with pytest.raises(ValueError):
        fm.RateLimiter(6)


def test_accept_rules():
    assert fm.accept(obj(1)) is None
    assert fm.accept(obj(1, pd=False)) == "非公有领域"
    assert fm.accept(obj(1, image=False)) == "没有图片"
    assert fm.accept(obj(1, culture="Japan")) == "不是中国"
    bowl = {**obj(1, cls="Ceramics"), "objectName": "Bowl"}
    assert fm.accept(bowl) == "不是织物"


def test_run_writes_manifest_and_resumes(tmp_path):
    objects = {i: obj(i) for i in (1, 2, 3)}
    objects[2] = obj(2, pd=False)
    get, calls = fake_site(objects, [1, 2, 3, 99])
    c = FakeClock()
    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"

    stats = fm.run(args(ids=[1, 2, 3, 99]), fetcher, manifest, images)
    assert stats["new"] == 2
    assert stats["rejected"] == {"非公有领域": 1, "记录不存在": 1}
    lines = [json.loads(x) for x in manifest.read_text("utf-8").splitlines()]
    assert [r["id"] for r in lines] == ["met:1", "met:3"]
    need = {
        "id",
        "title",
        "period",
        "medium",
        "url",
        "image_url",
        "license",
        "downloaded_at",
    }
    assert need <= set(lines[0])
    assert lines[0]["license"] == "CC0"
    assert lines[0]["image_url"] == "https://img/small/1.jpg"
    assert (images / "met-1-web-large.jpg").read_bytes() == b"JPEG"
    # 每两次请求间隔不少于 0.25 秒
    assert all(s <= 0.25 + 1e-9 for s in c.slept)
    assert c.t >= 0.25 * (len(calls) - 1) - 1e-9

    again = fm.run(args(ids=[1, 2, 3]), fetcher, manifest, images)
    assert again["new"] == 0 and again["skipped"] == 2


def test_run_uses_seeds_then_search(tmp_path):
    objects = {i: obj(i) for i in [*fm.SEEDS, 500]}
    get, calls = fake_site(objects, [500, fm.SEEDS[0]])
    c = FakeClock()
    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    manifest = tmp_path / "m.jsonl"
    fm.run(args(no_images=True), fetcher, manifest, tmp_path / "img")
    ids = [json.loads(x)["id"] for x in manifest.read_text("utf-8").splitlines()]
    assert ids == [f"met:{i}" for i in fm.SEEDS] + ["met:500"]
    assert not any("img/" in u for u in calls), "--no-images 不下图"


def _searches(calls):
    return [
        urllib.parse.parse_qs(urllib.parse.urlsplit(u).query)
        for u in calls
        if "/search?" in u
    ]


def test_search_pages_through_v1_1():
    get, calls = fake_site({}, list(range(1000, 1250)))
    c = FakeClock()
    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    ids = list(fm.search_ids(fetcher, "silk", page_size=100))
    assert ids == list(range(1000, 1250))
    assert all("/v1.1/search?" in u for u in calls)
    pages = _searches(calls)
    assert [p["offset"] for p in pages] == [["0"], ["100"], ["200"]]
    assert all(p["limit"] == ["100"] for p in pages)
    assert pages[0]["q"] == ["silk"] and pages[0]["geoLocation"] == ["China"]


def test_search_empty_result():
    get, calls = fake_site({}, [])
    fetcher = fm.Fetcher(fm.RateLimiter(5, clock=lambda: 0, sleep=lambda s: 0), get)
    assert list(fm.search_ids(fetcher, "nothing")) == []
    assert len(calls) == 1


def test_run_stops_paging_at_limit(tmp_path):
    """凑够 --limit 就不再翻页；跨检索词和种子去重。"""
    ids = list(range(1000, 1300))
    objects = {i: obj(i) for i in [*fm.SEEDS, *ids]}
    # 第二页里混进种子编号，检验去重
    search = [*ids[:150], fm.SEEDS[0], *ids[150:]]
    get, calls = fake_site(objects, search)
    c = FakeClock()
    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    manifest = tmp_path / "m.jsonl"
    stats = fm.run(
        args(no_images=True, limit=len(fm.SEEDS) + 120, queries=["silk", "kesi"]),
        fetcher,
        manifest,
        tmp_path / "img",
    )
    assert stats["new"] == len(fm.SEEDS) + 120
    got = [json.loads(x)["id"] for x in manifest.read_text("utf-8").splitlines()]
    assert len(got) == len(set(got))
    assert got[: len(fm.SEEDS)] == [f"met:{i}" for i in fm.SEEDS]
    # 120 条只需要前两页，第二个检索词不会被查
    pages = _searches(calls)
    assert [p["offset"] for p in pages] == [["0"], ["100"]]
    assert all(p["q"] == ["silk"] for p in pages)


def test_ids_skip_search():
    get, calls = fake_site({69767: obj(69767)}, [1, 2])
    fetcher = fm.Fetcher(fm.RateLimiter(5, clock=lambda: 0, sleep=lambda s: 0), get)
    assert list(fm.candidates(args(ids=[69767, 69767]), fetcher)) == [69767]
    assert calls == []


def test_fetch_retries_429():
    c = FakeClock()
    attempts = []

    def get(url):
        attempts.append(url)
        if len(attempts) < 3:
            raise urllib.error.HTTPError(url, 429, "slow", {}, io.BytesIO())
        return b"ok"

    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    assert fetcher.fetch("u") == b"ok"
    assert len(attempts) == 3


def test_safe_url_escapes_spaces():
    url = "https://images.metmuseum.org/CRDImages/as/web-large/LC- 62_29_2_front.jpg"
    assert fm.safe_url(url) == (
        "https://images.metmuseum.org/CRDImages/as/web-large/LC-%2062_29_2_front.jpg"
    )
    already = "https://images.metmuseum.org/a/LC-%2062.jpg?x=1"
    assert fm.safe_url(already) == already
