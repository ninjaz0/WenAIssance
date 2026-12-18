"""点选母题与矢量化（任务书 12/18：点选母题得到矢量路径，失败时保留位图）。"""

import json
import re

import cv2
import numpy as np
import pytest

from app import routers as real_routers
from app.core.contracts import contract_errors
from app.vision import motif as M

GROUND, RED, BLUE = "#D8C8A0", "#B03020", "#203070"
HEXES = [GROUND, RED, BLUE]


def _bgr(hex_: str) -> tuple[int, int, int]:
    r, g, b = bytes.fromhex(hex_[1:])
    return (b, g, r)


def _cell(w=120, h=100) -> np.ndarray:
    """底色上一个带蓝色方块的红圆（中间），一个跨右下角的红圆，一个红色圆环。"""
    img = np.full((h, w, 3), _bgr(GROUND), np.uint8)
    cv2.circle(img, (40, 40), 22, _bgr(RED), -1)
    cv2.rectangle(img, (33, 33), (47, 47), _bgr(BLUE), -1)
    for dx in (0, -w):
        for dy in (0, -h):
            cv2.circle(img, (w - 5 + dx, h - 5 + dy), 14, _bgr(RED), -1)
    cv2.circle(img, (90, 30), 14, _bgr(RED), 4)
    return img


def _render(svg: str, shape) -> np.ndarray:
    """按 SVG 里的多边形顶点粗略画回去：只用来检查洞和颜色，不检查曲线。"""
    out = np.full((*shape, 3), 255, np.uint8)
    for d, fill in re.findall(r'<path d="([^"]+)" fill="(#[0-9A-F]{6})"/>', svg):
        polys = []
        for sub in d.split("Z"):
            nums = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", sub)]
            if len(nums) >= 6:
                # M x y 之后每个 Q 是 控制点 x y 中点 x y，控制点就是多边形顶点
                pts = np.array(nums[2:], float).reshape(-1, 4)[:, :2] - 0.5
                polys.append(np.round(pts).astype(np.int32))
        layer = np.zeros(shape, np.uint8)
        cv2.fillPoly(layer, polys, 1)
        out[layer > 0] = _bgr(fill)
    return out


def test_pick_disc_with_inner_square_is_two_color_vector():
    cell = _cell()
    picked = M.pick(cell, HEXES, 40, 40, tile=True)
    x, y, w, h = picked.bbox
    assert abs(x - 18) <= 1 and abs(y - 18) <= 1 and abs(w - 45) <= 2
    svg, agree = M.vectorize(picked, HEXES)
    assert svg is not None and agree > 0.95
    assert f'viewBox="0 0 {w} {h}"' in svg
    fills = re.findall(r'fill="(#[0-9A-F]{6})"', svg)
    assert fills == [RED, BLUE]  # 先画整块剪影，再叠小的颜色
    drawn = _render(svg, (h, w))
    assert tuple(drawn[h // 2, w // 2]) == _bgr(BLUE)
    assert tuple(drawn[h // 2, 4]) == _bgr(RED)


def test_motif_across_cell_border_is_picked_whole():
    cell = _cell()
    picked = M.pick(cell, HEXES, 118, 98, tile=True)
    x, y, w, h = picked.bbox
    # 圆心在 (115, 95)，半径 14：外框跨出单元右下边界
    assert x < 120 < x + w and y < 100 < y + h
    assert abs(w - 29) <= 2 and abs(h - 29) <= 2
    # 从左上角那一块点进去，得到同一个母题平移了一个花回
    other = M.pick(cell, HEXES, 2, 2, tile=True)
    assert (other.bbox[0] + 120, other.bbox[1] + 100) == (x, y)


def test_ring_keeps_its_hole():
    cell = _cell()
    picked = M.pick(cell, HEXES, 90, 17, tile=True)
    svg, _ = M.vectorize(picked, HEXES)
    assert svg is not None
    _, _, w, h = picked.bbox
    drawn = _render(svg, (h, w))
    assert tuple(drawn[h // 2, w // 2]) == (255, 255, 255)  # 环中间是空的
    # 外轮廓和洞的绕向相反，SVG 的 nonzero 规则才画得出洞
    polys = M._polygons(picked.mask)
    areas = [cv2.contourArea(p.astype(np.float32), oriented=True) for p in polys]
    assert len(areas) == 2 and areas[0] * areas[1] < 0


def test_ground_click_is_rejected():
    with pytest.raises(M.MotifError) as err:
        M.pick(_cell(), HEXES, 5, 50, tile=True)
    assert err.value.code == "ground"


def test_connected_lattice_is_too_large():
    cell = np.full((60, 60, 3), _bgr(GROUND), np.uint8)
    cv2.line(cell, (0, 30), (59, 30), _bgr(RED), 3)
    cv2.line(cell, (30, 0), (30, 59), _bgr(RED), 3)
    with pytest.raises(M.MotifError) as err:
        M.pick(cell, HEXES, 30, 30, tile=True)
    assert err.value.code == "too_large"
    # 不平铺时（团花、没有晶格的整图）同一张图可以整块抠出
    assert M.pick(cell, HEXES, 30, 30, tile=False).bbox == (0, 0, 60, 60)


def test_tiny_speck_and_outside_click():
    cell = np.full((60, 60, 3), _bgr(GROUND), np.uint8)
    cv2.rectangle(cell, (20, 20), (22, 22), _bgr(RED), -1)
    with pytest.raises(M.MotifError) as err:
        M.pick(cell, HEXES, 21, 21, tile=True)
    assert err.value.code == "too_small"
    with pytest.raises(M.MotifError) as err:
        M.pick(cell, HEXES, 60, 10, tile=True)
    assert err.value.code == "invalid_input"


def test_poor_vector_falls_back_to_raster(monkeypatch):
    """一致率不够或点数过多时 svg 为 None，位图照样可用。"""
    picked = M.pick(_cell(), HEXES, 40, 40, tile=True)
    monkeypatch.setattr(M, "MIN_AGREE", 1.01)
    svg, agree = M.vectorize(picked, HEXES)
    assert svg is None and 0.95 < agree <= 1
    monkeypatch.setattr(M, "MIN_AGREE", 0.85)
    monkeypatch.setattr(M, "MAX_POINTS", 3)
    assert M.vectorize(picked, HEXES)[0] is None
    rgba = M.cutout(picked)
    assert rgba.shape == (*picked.mask.shape, 4)
    assert (rgba[..., 3] == 255).sum() == picked.mask.sum()


# ---------- 接口 ----------


@pytest.fixture
def api(make_client):
    return make_client(routers=real_routers)


def _analyzed(api) -> dict:
    img = np.tile(_cell(), (5, 6, 1))
    ok, buf = cv2.imencode(".png", img)
    resp = api.post("/api/analyze", files={"file": ("x.png", buf.tobytes())})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["cell"] is not None
    return body


def _point(api, body, palette_index: int) -> tuple[float, float]:
    """在循环单元图上找一个属于第 palette_index 色、离色块边缘最远的点。"""
    data = np.frombuffer(api.get(body["cell"]["image"]).content, np.uint8)
    cell = cv2.imdecode(data, cv2.IMREAD_COLOR)
    labels = M.quantize(cell, [s["hex"] for s in body["palette"]])
    inside = (labels == palette_index).astype(np.uint8)
    dist = cv2.distanceTransform(inside, cv2.DIST_L2, 3)
    y, x = np.unravel_index(int(dist.argmax()), dist.shape)
    return float(x), float(y)


def test_api_motif(api):
    body = _analyzed(api)
    assert len(body["palette"]) >= 2
    x, y = _point(api, body, 1)
    resp = api.post(f"/api/analyze/{body['id']}/motif", json={"x": x, "y": y})
    assert resp.status_code == 200, resp.text
    motif = resp.json()
    assert motif["id"] == "m1" and motif["svg"]
    assert motif["svg"].startswith("<svg") and "<path" in motif["svg"]
    png = api.get(motif["mask"])
    assert png.status_code == 200
    rgba = cv2.imdecode(np.frombuffer(png.content, np.uint8), cv2.IMREAD_UNCHANGED)
    assert rgba.shape[2] == 4 and list(rgba.shape[1::-1]) == motif["bbox"][2:]

    again = api.post(f"/api/analyze/{body['id']}/motif", json={"x": x, "y": y})
    assert again.json()["id"] == "m2"
    assert again.json()["mask"] != motif["mask"]
    # 母题记进解纹记录，切换候选后记录重算、母题清空
    record = api.app.state.settings.var_dir / "analyses" / f"{body['id']}.json"
    saved = json.loads(record.read_text("utf-8"))
    assert [m["id"] for m in saved["motifs"]] == ["m1", "m2"]
    assert contract_errors("analysis", saved) == []


def test_api_motif_errors(api):
    body = _analyzed(api)
    url = f"/api/analyze/{body['id']}/motif"
    gx, gy = _point(api, body, 0)
    ground = api.post(url, json={"x": gx, "y": gy})
    assert ground.status_code == 422 and ground.json()["error"]["code"] == "ground"
    outside = api.post(url, json={"x": 10_000, "y": 0})
    assert outside.status_code == 422
    assert api.post(url, json={"x": "NaN", "y": 0}).status_code == 422
    assert api.post(url, json={"x": 1}).status_code == 422
    missing = api.post("/api/analyze/an_nothere/motif", json={"x": 1, "y": 1})
    assert missing.status_code == 404
    assert api.post("/api/analyze/../motif", json={"x": 1, "y": 1}).status_code == 404
