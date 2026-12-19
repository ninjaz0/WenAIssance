"""解纹：合成已知晶格的图，检查晶格、循环单元、契约和耗时。

合成图的成绩不能当作真实文物图的成绩对外报告（任务书 A 第 7 节）。
"""

import json
import time

import cv2
import numpy as np
import pytest

from app import routers as real_routers
from app.core.contracts import contract_errors
from app.vision.cell import normalize, rotate, stack_cell
from app.vision.lattice import search
from tests.synth import pattern, same_lattice

CASES = {
    "rect": ((280, 0), (0, 200), 0.0),
    "small": ((60, 0), (0, 60), 0.0),
    "centered": ((200, 0), (100, 130), 0.0),
    "hex": ((150, 0), (75, 129.9), 0.0),
    "rotated": ((240, 0), (0, 180), 7.0),
}


def _png(img) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


@pytest.fixture(scope="module")
def images():
    return {
        name: pattern(a, b, angle=ang, seed=3) for name, (a, b, ang) in CASES.items()
    }


@pytest.mark.parametrize("name", CASES)
def test_first_candidate_is_true_lattice(images, name):
    img, ta, tb = images[name]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lats, _ = search(gray, np.ones(gray.shape, np.uint8))
    assert lats, "没有找到晶格"
    assert same_lattice(ta, tb, lats[0].a, lats[0].b), (lats[0].a, lats[0].b)
    assert len(lats) == 3


def test_top3_contains_half_or_double(images):
    img, _, _ = images["rect"]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lats, _ = search(gray, np.ones(gray.shape, np.uint8))
    ratios = sorted(round(lat.area / lats[0].area, 1) for lat in lats[1:])
    assert all(r in (0.5, 2.0) for r in ratios), ratios


def test_kinds(images):
    expect = {"rect": "rect", "centered": "centered", "hex": "hex", "rotated": "rect"}
    for name, kind in expect.items():
        img, _, _ = images[name]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        lats, _ = search(gray, np.ones(gray.shape, np.uint8))
        assert normalize(lats[0].a, lats[0].b).kind == kind, name


def test_cell_reproduces_pattern(images):
    """叠出的循环单元平铺后，应当和原图的一块几乎一样（只差相位）。"""
    img, _, _ = images["rect"]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    mask = np.ones(gray.shape, np.uint8)
    lats, _ = search(gray, mask)
    rc = normalize(lats[0].a, lats[0].b)
    rimg, rmask = rotate(img, mask, rc.angle_deg)
    res = stack_cell(rimg, rmask, rc)
    cell = res["cell"]
    h, w = cell.shape[:2]
    tiled = np.tile(cell, (3, 3, 1))
    patch = img[300 : 300 + h, 300 : 300 + w]
    score = cv2.matchTemplate(tiled, patch, cv2.TM_CCOEFF_NORMED).max()
    assert score > 0.95, score
    assert res["evidence"].max() >= 20


def test_damage_does_not_leak_into_cell():
    """已知结构上加 10% 污渍：循环单元里不应留下污渍颜色的大块。"""
    img, ta, tb = pattern((220, 0), (0, 160), damage=0.1, seed=3)
    clean, _, _ = pattern((220, 0), (0, 160), damage=0.0, seed=3)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    mask = np.ones(gray.shape, np.uint8)
    lats, _ = search(gray, mask)
    assert same_lattice(ta, tb, lats[0].a, lats[0].b)
    rc = normalize(lats[0].a, lats[0].b)
    res = stack_cell(*rotate(img, mask, rc.angle_deg), rc)
    tiled = np.tile(res["cell"], (3, 3, 1))
    h, w = res["cell"].shape[:2]
    score = cv2.matchTemplate(
        tiled, clean[300 : 300 + h, 300 : 300 + w], cv2.TM_CCOEFF_NORMED
    ).max()
    assert score > 0.9, score


# ---------- 接口 ----------


@pytest.fixture
def api(make_client):
    return make_client(routers=real_routers)


def _assert_palette(body):
    palette = body["palette"]
    assert 1 <= len(palette) <= 8
    assert all(s["name"] and s["approx"] is True for s in palette)
    assert body["wenpu_draft"]["palette"] == [
        {"id": f"c{i}", "hex": s["hex"], "name": s["name"], "approx": True}
        for i, s in enumerate(palette, 1)
    ]
    assert not any("暂无色名" in warning for warning in body["warnings"])


def test_api_analyze_contract_and_time(api, images):
    img, ta, tb = images["rect"]
    t = time.perf_counter()
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    elapsed = time.perf_counter() - t
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert contract_errors("analysis", body) == []
    assert elapsed < 8, f"单张 {elapsed:.1f} 秒，超过 8 秒"
    assert body["composition"] == "wallpaper"
    lat = body["lattices"][0]
    assert same_lattice(ta, tb, lat["a"], lat["b"])
    assert api.get(body["cell"]["image"]).status_code == 200
    assert api.get(body["cell"]["evidence"]).status_code == 200
    motif = body["wenpu_draft"]["motifs"]["cell"]
    assert motif["href"] == body["cell"]["image"]
    assert motif["px"] == [body["cell"]["width"], body["cell"]["height"]]
    _assert_palette(body)


def test_api_roi_and_source(api, images):
    img, _, _ = images["rect"]
    roi = {"type": "quad", "points": [[100, 80], [1300, 90], [1290, 880], [110, 870]]}
    source = {
        "id": "met:69767",
        "title": "Textile fragment with dragon medallions",
        "license": "CC0",
    }
    resp = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(img), "image/png")},
        data={"roi": json.dumps(roi), "source": json.dumps(source), "px_per_mm": "3.5"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["roi"]["type"] == "quad"
    assert body["source"]["id"] == "met:69767"
    assert body["wenpu_draft"]["sources"][0]["id"] == "met:69767"
    assert body["px_per_mm"] == 3.5
    assert body["image"]["width"] <= 1400


def test_api_choose(api, images):
    img, _, _ = images["rect"]
    first = api.post(
        "/api/analyze", files={"file": ("x.png", _png(img), "image/png")}
    ).json()
    resp = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 1})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["chosen"] == 1
    _assert_palette(body)
    assert body["cell"]["image"] != first["cell"]["image"]
    assert contract_errors("analysis", body) == []
    bad = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 5})
    assert bad.status_code == 422
    missing = api.post("/api/analyze/an_nothere/choose", json={"index": 0})
    assert missing.status_code == 404


def test_api_no_structure(api):
    rng = np.random.default_rng(0)
    noise = cv2.GaussianBlur(
        rng.integers(0, 255, (600, 800, 3), dtype=np.uint8), (0, 0), 6
    )
    resp = api.post("/api/analyze", files={"file": ("n.png", _png(noise), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert contract_errors("analysis", body) == []
    _assert_palette(body)
    if body["composition"] == "unknown":
        assert (
            body["lattices"] == [] and body["cell"] is None and body["chosen"] is None
        )


def test_api_solid_color_without_lattice(api):
    img = np.full((160, 160, 3), (240, 236, 214), np.uint8)
    resp = api.post(
        "/api/analyze", files={"file": ("moon.png", _png(img), "image/png")}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["cell"] is None
    _assert_palette(body)
    assert body["palette"] == [
        {"hex": "#D6ECF0", "name": "月白", "approx": True, "share": 1.0}
    ]


def test_api_bad_inputs(api):
    r = api.post(
        "/api/analyze", files={"file": ("x.png", b"not an image", "image/png")}
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "bad_image"
    img = np.zeros((300, 300, 3), np.uint8)
    r = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(img), "image/png")},
        data={"roi": "{oops"},
    )
    assert r.status_code == 422
    r = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(img), "image/png")},
        data={"source": json.dumps({"title": "缺编号"})},
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "contract_invalid"


def _rect(last):
    return json.dumps(
        {"type": "rect", "points": [[20, 25], [350, 25], [350, 480], [20, last]]}
    )


BAD_FORMS = {
    # Windows 联测里实际回 500 的两例
    "empty-string coord": {"roi": _rect("")},
    # 同一类：坐标类型不对或不是有限数
    "numeric string": {"roi": _rect("480")},
    "bool coord": {"roi": _rect(True)},
    "null coord": {"roi": _rect(None)},
    "NaN literal": {"roi": _rect(480).replace("480]]", "NaN]]")},
    "Infinity literal": {"roi": _rect(480).replace("480]]", "Infinity]]")},
    "huge int": {"roi": _rect(10**400)},
    "ragged points": {
        "roi": json.dumps({"type": "rect", "points": [[0, 0], [9], [9, 9], [0, 9]]})
    },
    "points not list": {"roi": json.dumps({"type": "rect", "points": "abc"})},
    "roi is list": {"roi": "[1, 2]"},
    "roi is number": {"roi": "5"},
    "roi is empty object": {"roi": "{}"},
    "px_per_mm nan": {"px_per_mm": "nan"},
    "px_per_mm inf": {"px_per_mm": "inf"},
    "source NaN": {
        "source": '{"id": "met:1", "title": "x", "license": "CC0", "w": NaN}'
    },
}


@pytest.mark.parametrize("name", BAD_FORMS)
def test_api_bad_form_is_422_not_500(api, name):
    img = pattern((120, 0), (0, 100), seed=3)[0][:500, :500]
    r = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(img), "image/png")},
        data=BAD_FORMS[name],
    )
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] in ("bad_image", "invalid_input")


def test_api_empty_file_is_422(api):
    r = api.post("/api/analyze", files={"file": ("x.png", b"", "image/png")})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == "bad_image"
    assert api.get("/api/health").status_code == 200


def test_api_roi_null_means_whole_image(api):
    img = pattern((120, 0), (0, 100), seed=3)[0][:500, :500]
    r = api.post(
        "/api/analyze",
        files={"file": ("x.png", _png(img), "image/png")},
        data={"roi": "null"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["roi"]["points"][2] == [500.0, 500.0]


# ---------- 切不出花回的候选（真实图 met:67953 框选后回 500 的回归） ----------


def test_fits_and_rotated_shape():
    from app.vision.cell import fits, rotated_shape

    assert rotated_shape((200, 300), 0.1) == (200, 300)
    h, w = rotated_shape((200, 300), 90)
    assert (h, w) == (300, 200)
    ok = normalize(np.array([100.0, 0]), np.array([0.0, 80]))
    assert fits((200, 300), ok)
    too_wide = normalize(np.array([400.0, 0]), np.array([0.0, 80]))
    assert not fits((200, 300), too_wide)
    too_thin = normalize(np.array([5.0, 0]), np.array([0.0, 80]))
    assert not fits((200, 300), too_thin)


@pytest.mark.parametrize("shift", [40.0, 40.0004])
def test_supercell_taller_than_work_image_falls_back_to_primitive(shift):
    # 下一行错开 1/3 个花回宽时，精确矩形超单元要 3 行高（900 像素），竖向只有约 2.5
    # 个周期的图里放不下。此时用原胞的斜格近似，不能整组丢掉、只剩倍周期变体。
    from app.vision.cell import fits

    a, b = np.array([120.0, 0.0]), np.array([shift, 300.0])
    assert normalize(a, b).v[1] == pytest.approx(900)
    rc = normalize(a, b, (760, 560))
    assert rc.kind == "oblique" and not rc.exact
    assert rc.u[0] == pytest.approx(120) and rc.v[1] == pytest.approx(300)
    assert fits((760, 560), rc)
    # 放得下时仍取精确超单元
    assert normalize(a, b, (900, 560)).exact
    # 低于一个原胞高度时，仍须拒绝这个候选。
    assert not fits((299, 560), normalize(a, b, (299, 560)))


def test_supercell_can_fit_after_rotating_work_image():
    # 原图高 850，旋转 7 度后的画布可以容纳 900 像素的精确花回。
    angle = np.radians(7)
    c, s = np.cos(angle), np.sin(angle)
    rot = np.array([[c, -s], [s, c]])
    rc = normalize(rot @ [120.0, 0.0], rot @ [40.0, 300.0], (850, 560))
    assert rc.exact and rc.v[1] == pytest.approx(900)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_api_keeps_primitive_when_exact_supercell_is_too_tall(api, seed):
    from tests.synth import tiled_texture

    gray = tiled_texture((120, 0), (40, 300), (560, 760), seed)
    img = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    lat = body["lattices"][0]
    assert lat["kind"] == "oblique"
    assert any("位图近似" in warning for warning in body["warnings"])
    assert same_lattice((120, 0), (40, 300), lat["a"], lat["b"], tol=0.05), lat


def _fake_search(lats):
    from app.vision.lattice import Lattice

    def search(gray, mask):
        return [
            Lattice(np.array(a, float), np.array(b, float), s, explain=0.9)
            for a, b, s in lats
        ], {}

    return search


def test_choose_restores_approximate_cell_from_rounded_vectors(api, monkeypatch):
    from app.vision import analyze as engine

    img, _, _ = pattern((120, 0), (40, 300), size=(560, 760))
    monkeypatch.setattr(
        engine,
        "search",
        _fake_search([((120, 0), (0, 150), 0.9), ((120, 0), (40.0004, 300), 0.8)]),
    )
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["chosen"] == 0
    assert body["lattices"][1]["b"] == [40, 300]
    chosen = api.post(f"/api/analyze/{body['id']}/choose", json={"index": 1})
    assert chosen.status_code == 200, chosen.text
    result = chosen.json()
    assert contract_errors("analysis", result) == []
    assert result["chosen"] == 1
    assert result["cell"]["height"] == 300
    assert any("位图近似" in warning for warning in result["warnings"])


def test_api_drops_unusable_candidates(api, images, monkeypatch):
    from app.vision import analyze as engine

    img, _, _ = images["rect"]
    h, w = img.shape[:2]
    monkeypatch.setattr(
        engine,
        "search",
        _fake_search([((w * 3, 0), (0, 200), 0.6), ((280, 0), (0, 200), 0.5)]),
    )
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert len(body["lattices"]) == 1
    assert contract_errors("analysis", body) == []


@pytest.mark.parametrize("angle", [5, 15])
def test_oblique_stripes_use_the_work_image_without_a_false_rosette(api, angle):
    y, x = np.indices((192, 256))
    theta = np.deg2rad(angle)
    coord = x * np.cos(theta) + y * np.sin(theta)
    img = (120 + 70 * np.sin(2 * np.pi * coord / 36)).astype(np.uint8)
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["composition"] == "unknown" and body["symmetry"] is None
    assert not body["lattices"] and body["cell"] is None and body["chosen"] is None
    assert (
        body["wenpu_draft"]["motifs"]["cell"]["href"] == f"/files/work/{body['id']}.png"
    )
    assert contract_errors("analysis", body) == []


@pytest.mark.parametrize(
    ("angle", "hard", "radius", "contrast"),
    [
        (0, True, 4, 30),
        (0, True, 6, 60),
        (15, True, 6, 30),
        (15, True, 6, 60),
        (0, False, 6, 40),
        (15, False, 10, 80),
        (30, False, 6, 40),
    ],
)
def test_striped_ground_keeps_the_full_dot_repeat(api, angle, hard, radius, contrast):
    # 条纹每 20 像素重复，散花的完整花回是 48 × 40，不能按条宽截断。
    y, x = np.indices((320, 320))
    t = np.deg2rad(angle)
    u = x * np.cos(t) + y * np.sin(t)
    v = -x * np.sin(t) + y * np.cos(t)
    wave = np.sin(v * (2 * np.pi / 20))
    dots = np.hypot((u + 24) % 48 - 24, (v + 20) % 40 - 20) < radius
    gray = 125 + 110 * (np.sign(wave) if hard else wave) + contrast * dots
    img = np.clip(gray, 0, 255).astype(np.uint8)
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert contract_errors("analysis", body) == []
    assert body["composition"] == "wallpaper" and body["chosen"] == 0
    a = np.array([np.cos(t), np.sin(t)]) * 48
    b = np.array([-np.sin(t), np.cos(t)]) * 40
    lat = body["lattices"][0]
    assert same_lattice(a, b, lat["a"], lat["b"], tol=0.05), lat
    assert body["wenpu_draft"]["motifs"]["cell"]["href"] == body["cell"]["image"]


def test_api_all_candidates_unusable_means_no_lattice(api, images, monkeypatch):
    from app.vision import analyze as engine

    img, _, _ = images["rect"]
    w = img.shape[1]
    monkeypatch.setattr(engine, "search", _fake_search([((w * 3, 0), (0, 200), 0.6)]))
    resp = api.post("/api/analyze", files={"file": ("x.png", _png(img), "image/png")})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["lattices"] == [] and body["cell"] is None
    assert contract_errors("analysis", body) == []


def test_api_choose_unusable_is_422(api, images, make_client):
    img, _, _ = images["rect"]
    first = api.post(
        "/api/analyze", files={"file": ("x.png", _png(img), "image/png")}
    ).json()
    settings = api.app.state.settings
    path = settings.var_dir / "analyses" / f"{first['id']}.json"
    record = json.loads(path.read_text("utf-8"))
    record["lattices"][1]["a"] = [img.shape[1] * 3.0, 0.0]
    path.write_text(json.dumps(record), "utf-8")
    resp = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 1})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "bad_lattice"
