"""X 光要用的数据：cell.quad 标出高亮花回，单元图贴回去应与原图吻合，对称中心落在花回里。

合成图的成绩不能当作真实文物图的成绩对外报告（任务书 A 第 7 节）。
"""

import cv2
import numpy as np
import pytest

from app.core.contracts import contract_errors
from tests.synth import pattern
from tests.test_symmetry import cell_for


@pytest.fixture
def api(make_client):
    from app import routers as real_routers

    return make_client(routers=real_routers)


def _png(img: np.ndarray) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


def _post(api, img: np.ndarray) -> dict:
    body = api.post(
        "/api/analyze", files={"file": ("x.png", _png(img), "image/png")}
    ).json()
    assert contract_errors("analysis", body) == []
    return body


def _paste_score(api, body: dict, work: np.ndarray) -> float:
    """把单元图按 quad 贴回工作图，在 quad 内比归一化相关。"""
    data = api.get(body["cell"]["image"]).content
    cell = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    h, w = cell.shape
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32(body["cell"]["quad"])
    m = cv2.getPerspectiveTransform(src, dst)
    size = (work.shape[1], work.shape[0])
    pasted = cv2.warpPerspective(cell, m, size).astype(np.float32)
    inside = cv2.warpPerspective(np.full((h, w), 255, np.uint8), m, size) == 255
    inside = cv2.erode(inside.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY).astype(np.float32)
    x, y = pasted[inside], gray[inside]
    x, y = x - x.mean(), y - y.mean()
    return float((x * y).sum() / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-9))


@pytest.mark.parametrize("angle", [0.0, 7.0])
def test_quad_matches_cell_content(api, angle):
    img, _, _ = pattern((240, 0), (0, 180), angle=angle, seed=3)
    body = _post(api, img)
    quad = np.array(body["cell"]["quad"])
    assert quad.shape == (4, 2)
    # 四角依次是左上、右上、右下、左下：边长等于单元尺寸
    assert np.hypot(*(quad[1] - quad[0])) == pytest.approx(body["cell"]["width"], abs=1)
    assert np.hypot(*(quad[3] - quad[0])) == pytest.approx(
        body["cell"]["height"], abs=1
    )
    # 高亮花回在工作图中央附近
    center = quad.mean(axis=0)
    w, h = body["image"]["width"], body["image"]["height"]
    assert abs(center[0] - w / 2) <= body["cell"]["width"]
    assert abs(center[1] - h / 2) <= body["cell"]["height"]
    assert _paste_score(api, body, img) > 0.9


def test_quad_follows_fractional_period(api):
    # 花回原点要按浮点周期算；按单元图的整数尺寸算，行号、列号越大偏得越多
    img, _, _ = pattern((33.4, 0), (0, 32.45), size=(500, 400), noise=0, seed=3)
    body = _post(api, img)
    assert _paste_score(api, body, img) > 0.9


def test_symmetry_centers_inside_highlighted_tile(api):
    cell, _ = cell_for("p4m", 7)
    tile = np.tile(cell.astype(np.uint8), (6, 8))
    body = _post(api, cv2.cvtColor(tile, cv2.COLOR_GRAY2BGR))
    assert body["symmetry"]["group"] == "p4m"
    quad = np.array(body["cell"]["quad"], np.float32)
    centers = [op["center"] for op in body["symmetry"]["ops"] if "center" in op]
    assert centers
    for c in centers:
        # 落在花回里或边上（中心可以在花回的边角）
        assert cv2.pointPolygonTest(quad, (float(c[0]), float(c[1])), True) >= -1.5


def test_no_quad_without_lattice(api):
    rng = np.random.default_rng(0)
    noise = rng.integers(0, 255, (400, 400, 3), np.uint8)
    body = _post(api, noise)
    assert body["cell"] is None
