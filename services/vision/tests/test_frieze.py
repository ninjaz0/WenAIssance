"""带饰群合成回归。图案由独立的拼接、翻转生成，真值不传给解纹接口。"""

import json
import subprocess
from pathlib import Path

import cv2
import numpy as np
import pytest

from app import routers
from app.core.cache import HIT_WARNING
from app.core.contracts import contract_errors
from app.vision import frieze
from tests.synth import row_bands
from tests.test_xray import _paste_score, _png, _post

OPS = {
    "p1": [],
    "p1m1": ["vertical"],
    "p11m": ["horizontal"],
    "p11g": ["glide"],
    "p2": ["rot2"],
    "p2mg": ["vertical", "glide", "rot2"],
    "p2mm": ["vertical", "horizontal", "rot2"],
}


@pytest.fixture
def api(make_client):
    return make_client(routers=routers)


def tile(group, width=96, height=72):
    rng = np.random.default_rng(912)
    base = rng.integers(0, 256, (height, width, 3), np.uint8)
    base = cv2.GaussianBlur(base, (0, 0), 1.1)
    if "vertical" in OPS[group]:
        left = base[:, : width // 2]
        base = np.hstack([left, left[:, ::-1]])
    top = base[: height // 2]
    if "horizontal" in OPS[group]:
        return np.vstack([top, top[::-1]])
    if "glide" in OPS[group]:
        return np.vstack([top, np.roll(top[::-1], width // 2, axis=1)])
    if group == "p2":
        return np.vstack([top, top[::-1, ::-1]])
    return base


def strip(group, phase=17, angle=0, bg=127):
    cell = np.roll(tile(group), phase, axis=1)
    img = np.tile(cell, (1, 6, 1))
    if angle == 0:
        return img
    if angle == 90:
        return cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    h, w = img.shape[:2]
    affine = cv2.getRotationMatrix2D(((w - 1) / 2, (h - 1) / 2), -angle, 1)
    affine[1, 2] += 105
    return cv2.warpAffine(img, affine, (w, h + 210), borderValue=(bg, bg, bg))


@pytest.mark.parametrize("group", OPS)
@pytest.mark.parametrize("angle,phase", [(0, 17), (90, -13), (-19, 31)])
def test_group_and_phase_in_work_coordinates(api, group, angle, phase):
    img = strip(group, phase, angle)
    result = _post(api, img)
    assert result["composition"] == "frieze", result["lattices"]
    assert result["chosen"] == 0
    lat = result["lattices"][0]
    t = np.radians(angle)
    axis = np.array([np.cos(t), np.sin(t)])
    np.testing.assert_allclose(lat["a"], 96 * axis, atol=0.5)
    assert lat["b"] == [0, 0]
    assert lat["score"] > 0.8 and lat["copies"] >= 3
    assert result["cell"]["evidence_max"] >= 3
    assert _paste_score(api, result, img) > 0.85
    sym = result["symmetry"]
    assert sym["group"] == group, sym
    found = []
    quad = np.array(result["cell"]["quad"], np.float32)
    for op in sym["ops"]:
        assert 0.85 < op["score"] <= 1
        if op["type"] == "rot2":
            point = op["center"]
            found.append("rot2")
        else:
            point = op["axis"]["point"]
            dot = abs(axis @ op["axis"]["dir"])
            if op["type"] == "glide":
                assert dot > 0.98
                found.append("glide")
            else:
                found.append("vertical" if dot < 0.02 else "horizontal")
        assert cv2.pointPolygonTest(quad, point, True) >= -1
        offset = np.array(point) - (np.array(img.shape[1::-1]) - 1) / 2
        if found[-1] in ("vertical", "rot2"):
            shift = 24 if group == "p2mg" and found[-1] == "rot2" else 0
            assert abs((offset @ axis - phase - shift + 24) % 48 - 24) < 1.5
        if found[-1] != "vertical":
            assert abs(offset @ [-axis[1], axis[0]]) < 1.5
    assert found == OPS[group]
    draft = result["wenpu_draft"]
    assert not contract_errors("wenpu", draft)
    layer = draft["layers"][-1]
    assert (layer["type"], layer["group"]) == ("frieze", group)
    item = layer["items"][0]
    assert item["motif"] == ("cell" if group == "p1" else "unit")
    motif = draft["motifs"][item["motif"]]
    assert api.get(motif["href"]).status_code == 200
    area = item["size"] ** 2 * motif["px"][1] / motif["px"][0]
    repeat = draft["repeat"]
    assert area * (len(found) + 1) == pytest.approx(repeat["w"] * repeat["h"])


@pytest.mark.parametrize("group", OPS)
def test_breaking_symmetry_and_repetition(group):
    cell = tile(group)
    assert frieze.symmetry(cell, None).group is None
    rng = np.random.default_rng(72)
    cell[:, :60] = rng.integers(0, 256, cell[:, :60].shape, np.uint8)
    assert frieze.symmetry(cell, 1).group == "p1"
    img = strip(group)
    img[:, 150:] = rng.integers(0, 256, img[:, 150:].shape, np.uint8)
    assert not frieze.periods(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), None)


@pytest.mark.parametrize("bg", [0, 255])
def test_high_contrast_slanted_band(api, bg):
    img = strip("p2mg", angle=21, bg=bg)
    result = _post(api, img)
    assert result["composition"] == "frieze"
    assert result["symmetry"]["group"] == "p2mg"
    assert 66 <= result["cell"]["height"] <= 74
    assert _paste_score(api, result, img) > 0.9


def test_second_direction_with_weaker_repetition_is_preserved(api):
    img = np.tile(tile("p1"), (6, 5, 1))
    h, w = img.shape[:2]
    y, x = np.indices((h, w), np.float32)
    stretched = y + 0.025 * (y - h / 2) ** 2 / (h / 2)
    img = cv2.remap(img, x, stretched, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    result = _post(api, img)
    assert result["composition"] == "wallpaper"
    assert result["lattices"][0]["b"] != [0, 0]


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_row_bands_have_only_the_planted_horizontal_period(api, seed):
    # 与弱纹理实验的反例同源。能沿横向拼接，不能推断纵向也能平铺。
    img = row_bands(90, (560, 480), seed=seed)
    result = _post(api, img)
    assert result["composition"] == "frieze"
    assert result["lattices"][0]["a"] == pytest.approx([90, 0], abs=0.5)
    assert all(lat["b"] == [0, 0] for lat in result["lattices"])


def test_short_second_direction_has_evidence_across_the_strip(api):
    # 不到两个纵向周期，行内的附加纹理只沿水平方向重复。
    rng = np.random.default_rng(912)
    img = np.tile(tile("p1"), (2, 5, 1))[:118]
    row = rng.normal(0, 30, (118, 96, 3))
    img = np.clip(
        img + np.tile(row, (1, 5, 1)) + rng.normal(0, 18, img.shape), 0, 255
    ).astype(np.uint8)
    result = _post(api, img)
    assert result["composition"] == "wallpaper"
    a, b = (result["lattices"][0][k] for k in ("a", "b"))
    assert sorted(np.linalg.norm([a, b], axis=1)) == pytest.approx([72, 96], abs=1)


def test_partial_match_at_band_edges_keeps_the_stronger_horizontal_period():
    # 带高只有一个横向花回的 3/4，边缘重合产生了弱纵向候选。
    rng = np.random.default_rng(38)
    patch = rng.normal(128, 22, (72, 96))
    patch[42:] = 0.5 * patch[:30] + 0.5 * patch[42:]
    gray = np.tile(patch, (1, 6)) + rng.normal(0, 7, (72, 576))
    gray = np.clip(gray, 0, 255).astype(np.uint8)
    proposal = frieze.Lattice(np.array([96, 0]), np.array([0, 42]), 0.55)
    bands = frieze.periods(gray, proposal)
    assert bands and bands[0].a == pytest.approx([96, 0], abs=0.5)


def test_oblique_stripes_and_a_weak_crossing_are_not_bands(api):
    y, x = np.indices((192, 256))
    t = np.deg2rad(15)
    u, v = x * np.cos(t) + y * np.sin(t), y * np.cos(t) - x * np.sin(t)
    stripes = 120 + 70 * np.sin(u * 2 * np.pi / 36)
    plain = _post(api, stripes.astype(np.uint8))
    assert plain["composition"] == "unknown" and plain["cell"] is None
    crossed = _post(api, (stripes + 5 * np.sin(v * 2 * np.pi / 31)).astype(np.uint8))
    assert crossed["composition"] == "wallpaper"
    assert crossed["lattices"][0]["b"] != [0, 0]


def test_smaller_hidden_period_conflicts_with_glide():
    half = tile("p11m")[:, :48]
    found = frieze.symmetry(np.hstack([half, half]), 1)
    assert found.group is None and found.confidence == 0
    assert {op["type"] for op in found.ops} == {"glide", "mirror"}


def test_switch_and_cache(api):
    img = strip("p2mg")
    first = _post(api, img)
    assert _post(api, img)["warnings"][-1] == HIT_WARNING
    assert len(first["lattices"]) == 2
    double = api.post(f"/api/analyze/{first['id']}/choose", json={"index": 1}).json()
    assert not contract_errors("analysis", double)
    assert double["composition"] == "frieze" and double["chosen"] == 1
    assert double["cell"]["width"] == 192
    assert double["symmetry"]["group"] is None
    assert double["wenpu_draft"]["layers"][0]["group"] == "p1"
    assert any("倍周期" in w for w in double["warnings"])
    href = first["wenpu_draft"]["motifs"]["unit"]["href"]
    unit = api.app.state.storage.path_for(href.removeprefix("/files/"))
    unit.unlink()
    back = api.post(f"/api/analyze/{double['id']}/choose", json={"index": 0}).json()
    assert back["id"] == first["id"] and back["cell"] == first["cell"]
    assert back["wenpu_draft"] == first["wenpu_draft"]
    assert unit.is_file()
    unit.unlink()
    assert _post(api, img)["id"] != first["id"]


def test_wenpu_engine_reproduces_the_cell(api):
    # 跑一次 Node，七组都过 TypeScript 契约、纹谱检查器和 PNG 渲染。
    samples = [_post(api, strip(group)) for group in OPS]
    for group in OPS:
        sample = _post(api, cv2.resize(strip(group), (95 * 6, 71)))
        assert sample["symmetry"]["group"] == group
        assert sample["cell"]["width"] == 95 and sample["cell"]["height"] == 71
        samples.append(sample)
    folder = api.app.state.settings.var_dir
    (folder / "samples.json").write_text(json.dumps(samples), encoding="utf-8")
    subprocess.run(
        ["node", Path(__file__).with_name("render-frieze.mjs"), folder],
        check=True,
    )
    for i, sample in enumerate(samples):
        png = (folder / f"render-{i}.png").read_bytes()
        rendered = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)
        assert rendered is not None and rendered[:, :, 3].min() == 255
        raw = api.get(sample["cell"]["image"]).content
        cell = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        assert rendered.shape[:2] == cell.shape[:2]
        rgb = rendered[:, :, :3]
        assert 1 - cv2.absdiff(cell, rgb).mean() / 255 >= 0.95
        assert cv2.matchTemplate(cell, rgb, cv2.TM_CCOEFF_NORMED).item() >= 0.97


def test_off_center_glide_does_not_wrap_the_band_edges(api):
    img = strip("p11g")[6:]
    result = _post(api, img)
    assert result["symmetry"]["group"] == "p11g"
    assert result["cell"]["height"] == 60
    axis = result["symmetry"]["ops"][0]["axis"]
    assert axis["point"][1] == pytest.approx(30, abs=0.5)
    assert _paste_score(api, result, img) > 0.95


def test_band_motifs_wrap_across_seam_only(api):
    img = np.full((82, 96, 3), 240, np.uint8)
    for y in (slice(12), slice(-12, None)):
        img[y, :8] = img[y, -8:] = [30, 40, 120]
    mark = np.int32([[24, 30], [42, 37], [61, 54], [54, 24]])
    cv2.fillPoly(img, [mark], (120, 60, 30))
    cv2.circle(img, (74, 50), 6, (10, 150, 90), -1)
    result = api.post(
        "/api/analyze",
        files={"file": ("strip.png", _png(np.tile(img, (1, 6, 1))), "image/png")},
        data={"px_per_mm": 8},
    ).json()
    assert not contract_errors("analysis", result)
    assert result["composition"] == "frieze"
    assert result["wenpu_draft"]["repeat"] == {"w": 12, "h": 10.25}
    picked = api.post(
        f"/api/analyze/{result['id']}/motif", json={"x": 2, "y": 4}
    ).json()
    assert picked["bbox"] == [-8, 0, 16, 12]
    assert api.get(picked["mask"]).status_code == 200
