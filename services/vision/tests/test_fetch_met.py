"""data/refs/fetch-met.py 的离线测试：不连网，用假的 HTTP。"""

import importlib.util
import io
import json
import urllib.error
import urllib.parse
from http.client import IncompleteRead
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


def test_fetch_survives_short_network_outage():
    """DNS 失败几次后恢复：不中断，退避等待逐次加长且不超过 60 秒。"""
    c = FakeClock()
    attempts = []

    def get(url):
        attempts.append(url)
        if len(attempts) <= 6:
            raise urllib.error.URLError(OSError(-2, "Name or service not known"))
        if len(attempts) == 7:
            raise TimeoutError("read timed out")
        return b"ok"

    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    assert fetcher.fetch("u") == b"ok"
    assert len(attempts) == 8


@pytest.mark.parametrize("failures", [1, 3])
def test_fetch_retries_incomplete_response(failures):
    """读到半张图片时整次重试，超过上限则报错，不返回残缺数据。"""
    c = FakeClock()
    calls = []

    def get(url):
        calls.append(url)
        if len(calls) <= failures:
            raise IncompleteRead(b"part", 4)
        return b"complete"

    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    if failures == 1:
        assert fetcher.fetch("image", net_retries=2) == b"complete"
        assert calls == ["image"] * 2
    else:
        with pytest.raises(IncompleteRead):
            fetcher.fetch("image", net_retries=2)
        assert calls == ["image"] * 3


def test_fetch_gives_up_after_long_outage():
    c = FakeClock()

    def get(url):
        raise urllib.error.URLError(OSError(-2, "Name or service not known"))

    fetcher = fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)
    try:
        fetcher.fetch("u", net_retries=2)
    except urllib.error.URLError:
        pass
    else:
        raise AssertionError("长时间断网应当报错退出")


def test_safe_url_escapes_spaces():
    url = "https://images.metmuseum.org/CRDImages/as/web-large/LC- 62_29_2_front.jpg"
    assert fm.safe_url(url) == (
        "https://images.metmuseum.org/CRDImages/as/web-large/LC-%2062_29_2_front.jpg"
    )
    already = "https://images.metmuseum.org/a/LC-%2062.jpg?x=1"
    assert fm.safe_url(already) == already


# ---------- 清单进仓库、图片不进：换电脑后补图（C 在 #15 的复核） ----------


def _preset(manifest, ids, with_file=True):
    """预置清单，模拟从仓库拉下来的状态：有记录，没有图片。"""
    recs = []
    for i in ids:
        url = f"https://images.metmuseum.org/CRDImages/as/web-large/{i}.jpg"
        recs.append(
            {
                "id": f"met:{i}",
                "title": f"Textile {i}",
                "image_url": url,
                "license": "CC0",
                "image_file": f"var/refs/images/met-{i}-web-large.jpg"
                if with_file
                else None,
            }
        )
    manifest.write_text(
        "".join(json.dumps(r) + "\n" for r in recs), "utf-8", newline="\n"
    )
    return recs


def _fetcher(get):
    c = FakeClock()
    return fm.Fetcher(fm.RateLimiter(4, clock=c.clock, sleep=c.sleep), get)


def test_restore_missing_images_from_manifest(tmp_path):
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"
    before = _preset(manifest, [11, 12, 13])
    get, calls = fake_site({}, [])

    first = fm.run(args(ids=[11, 12]), _fetcher(get), manifest, images)
    assert first["restored"] == 2 and first["new"] == 0 and first["skipped"] == 2
    assert sorted(p.name for p in images.iterdir()) == [
        "met-11-web-large.jpg",
        "met-12-web-large.jpg",
    ]
    assert calls == [before[0]["image_url"], before[1]["image_url"]], "只按清单补图"
    lines = [json.loads(x) for x in manifest.read_text("utf-8").splitlines()]
    assert lines == before, "清单不变，没有重复行"

    calls.clear()
    second = fm.run(args(ids=[11, 12]), _fetcher(get), manifest, images)
    assert second["restored"] == 0 and calls == [], "图片已在，不再请求"
    assert manifest.read_text("utf-8").count("met:11") == 1


def test_restore_all_without_ids(tmp_path):
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"
    _preset(manifest, [21, 22])
    get, _ = fake_site({}, [])
    stats = fm.run(args(limit=0), _fetcher(get), manifest, images)
    assert stats["restored"] == 2
    assert len(list(images.iterdir())) == 2


def test_restore_fills_image_file_for_no_images_records(tmp_path):
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"
    _preset(manifest, [31], with_file=False)
    get, _ = fake_site({}, [])
    stats = fm.run(args(ids=[31]), _fetcher(get), manifest, images)
    assert stats["restored"] == 1
    lines = [json.loads(x) for x in manifest.read_text("utf-8").splitlines()]
    assert len(lines) == 1
    assert lines[0]["image_file"] == "var/refs/images/met-31-web-large.jpg"
    assert (images / "met-31-web-large.jpg").exists()


def test_no_images_does_not_restore(tmp_path):
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"
    _preset(manifest, [41])
    get, calls = fake_site({}, [])
    stats = fm.run(args(ids=[41], no_images=True), _fetcher(get), manifest, images)
    assert stats["restored"] == 0 and calls == []


def test_restore_failure_is_reported(tmp_path):
    manifest, images = tmp_path / "manifest.jsonl", tmp_path / "images"
    _preset(manifest, [51])

    def gone(url):
        raise urllib.error.HTTPError(url, 404, "nf", {}, io.BytesIO())

    stats = fm.run(args(ids=[51]), _fetcher(gone), manifest, images)
    assert stats["restored"] == 0
    assert stats["rejected"] == {"补图失败": 1}


def test_e2_reports_missing_images(tmp_path, monkeypatch, capsys):
    spec = importlib.util.spec_from_file_location(
        "e2_run", ROOT / "eval" / "e2" / "run.py"
    )
    e2 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(e2)
    monkeypatch.setattr(e2, "ROOT", tmp_path)
    (tmp_path / "var/refs/images").mkdir(parents=True)
    (tmp_path / "var/refs/images/met-1-web-large.jpg").write_bytes(b"x")
    manifest = {
        "met:1": {"image_file": "var/refs/images/met-1-web-large.jpg"},
        "met:2": {"image_file": "var/refs/images/met-2-web-large.jpg"},
    }
    curated = {"images": [{"id": "met:1"}, {"id": "met:2"}, {"id": "met:3"}]}
    assert e2.missing_images(curated, manifest) == ["met:2", "met:3"]
    monkeypatch.setattr(e2, "load_manifest", lambda: manifest)
    monkeypatch.setattr(e2.Path, "read_text", lambda self, *a, **k: json.dumps(curated))
    assert e2.main([]) == 1
    out = capsys.readouterr().out
    assert "fetch-met.py --ids 2 3" in out
