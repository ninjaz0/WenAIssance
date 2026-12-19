"""对称判别：用 numpy 按群操作对称化随机场，造出已知群的周期图，不依赖纹谱渲染器。"""

import cv2
import numpy as np
import pytest

from app.vision import symmetry as sym

# 群操作写成分数坐标下的 (线性部分, 平移)，y 向下
I2 = np.eye(2)
ROT2 = -I2
ROT4 = np.array([[0.0, -1.0], [1.0, 0.0]])
MX = np.diag([-1.0, 1.0])  # x → −x，竖直镜像轴
MY = np.diag([1.0, -1.0])
H = (0.5, 0.5)

GROUPS = {
    "p1": [(I2, (0, 0))],
    "p2": [(I2, (0, 0)), (ROT2, (0, 0))],
    "pm": [(I2, (0, 0)), (MX, (0, 0))],
    "pg": [(I2, (0, 0)), (MX, (0, 0.5))],
    "cm": [(I2, (0, 0)), (MX, (0, 0)), (I2, H), (MX, H)],
    "pmm": [(I2, (0, 0)), (ROT2, (0, 0)), (MX, (0, 0)), (MY, (0, 0))],
    "pmg": [(I2, (0, 0)), (ROT2, (0, 0)), (MX, (0.5, 0)), (MY, (0.5, 0))],
    "pgg": [(I2, (0, 0)), (ROT2, (0, 0)), (MX, H), (MY, H)],
    "cmm": [(a, t) for a in (I2, ROT2, MX, MY) for t in ((0, 0), H)],
    "p4": [(np.linalg.matrix_power(ROT4, k), (0, 0)) for k in range(4)],
    "p4m": [
        (np.linalg.matrix_power(ROT4, k) @ m, (0, 0))
        for k in range(4)
        for m in (I2, MX)
    ],
    "p4g": [(np.linalg.matrix_power(ROT4, k), (0, 0)) for k in range(4)]
    + [(np.linalg.matrix_power(ROT4, k) @ MX, H) for k in range(4)],
}
SQUARE = {"p4", "p4m", "p4g"}
CENTERED = {"cm", "cmm"}


def field(size: tuple[int, int], seed: int) -> np.ndarray:
    """周期的随机场：噪声在环面上模糊，再加几个色块拉开对比。"""
    w, h = size
    rng = np.random.default_rng(seed)
    f = rng.normal(size=(h, w)).astype(np.float32)
    # 周期模糊：拼成 3×3 后模糊，取中间一块
    f = cv2.GaussianBlur(np.tile(f, (3, 3)), (0, 0), 1.5)[h : 2 * h, w : 2 * w]
    for _ in range(6):
        cx, cy, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(2, 5)
        ys, xs = np.mgrid[0:h, 0:w]
        dx = (xs - cx + w / 2) % w - w / 2
        dy = (ys - cy + h / 2) % h - h / 2
        f += 3 * np.exp(-(dx**2 + dy**2) / (2 * r * r)).astype(np.float32)
    return f


def symmetrize(f: np.ndarray, ops) -> np.ndarray:
    """对群里每个操作 g 取 f∘g 的平均，结果在整个群下不变。"""
    h, w = f.shape
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = xs / w, ys / h
    acc = np.zeros_like(f)
    for a, t in ops:
        nu = a[0, 0] * u + a[0, 1] * v + t[0]
        nv = a[1, 0] * u + a[1, 1] * v + t[1]
        mx = (np.mod(nu, 1) * w).astype(np.float32)
        my = (np.mod(nv, 1) * h).astype(np.float32)
        acc += cv2.remap(f, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    return acc / len(ops)


def cell_for(group: str, seed: int = 0) -> tuple[np.ndarray, str]:
    size = (96, 96) if group in SQUARE else (96, 128)
    img = symmetrize(field(size, seed), GROUPS[group])
    img = (img - img.min()) / (img.max() - img.min()) * 255
    return img.astype(np.float32), "centered" if group in CENTERED else "rect"


def test_best_shift_sign_and_subpixel():
    f = field((64, 48), 1).astype(np.float64)
    f = (f - f.mean()) / f.std()
    q = np.roll(f, (5, -7), axis=(0, 1))  # q(x) = f(x − s)，s = (−7, 5)
    score, t = sym.best_shift(f, q)
    assert score > 0.99
    np.testing.assert_allclose(t, [7, -5], atol=0.2)


@pytest.mark.parametrize("group", list(GROUPS))
def test_wallpaper_groups(group):
    for seed in (0, 1):
        cell, kind = cell_for(group, seed)
        res = sym.wallpaper(cell, kind, consistency=1.0)
        assert res.group == group, (seed, res.group)
        assert res.order == {
            "p1": 1,
            "pm": 1,
            "pg": 1,
            "cm": 1,
            "p4": 4,
            "p4m": 4,
            "p4g": 4,
        }.get(group, 2)


def _ncc(a: np.ndarray, b: np.ndarray) -> float:
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum()))


def _transform(img: np.ndarray, lin: np.ndarray, point: np.ndarray) -> np.ndarray:
    """绕 point 做线性变换，周期边界。"""
    m = np.hstack([lin, (point - lin @ point)[:, None]])
    h, w = img.shape
    return cv2.warpAffine(
        img, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP
    )


@pytest.mark.parametrize("group", ["p4m", "p4g", "pmg", "pgg", "cmm"])
def test_reported_centers_and_axes_leave_pattern_invariant(group):
    cell, kind = cell_for(group, 3)
    res = sym.wallpaper(cell, kind, consistency=1.0)
    assert res.group == group
    assert res.ops
    for op in res.ops:
        if "center" in op:
            n = int(op["type"][3:])
            moved = _transform(cell, sym.rotation(360 / n), np.asarray(op["center"]))
            assert _ncc(cell, moved) > 0.95, op
        elif op["type"] == "mirror":
            d = np.asarray(op["axis"]["dir"])
            lin = sym.reflection(np.degrees(np.arctan2(d[1], d[0])))
            moved = _transform(cell, lin, np.asarray(op["axis"]["point"]))
            assert _ncc(cell, moved) > 0.95, op
        else:  # 滑移：沿轴反射后再沿轴平移半个平行周期
            d = np.asarray(op["axis"]["dir"])
            lin = sym.reflection(np.degrees(np.arctan2(d[1], d[0])))
            moved = _transform(cell, lin, np.asarray(op["axis"]["point"]))
            h, w = cell.shape
            _, period = sym._period_along(d, sym.lattice_basis(w, h, kind))
            step = d * period / 2
            moved = cv2.warpAffine(
                moved,
                np.float64([[1, 0, step[0]], [0, 1, step[1]]]),
                (w, h),
                flags=cv2.INTER_LINEAR,
                borderMode=cv2.BORDER_WRAP,
            )
            assert _ncc(cell, moved) > 0.95, op


def test_false_centering_falls_back_to_rect():
    """p4g 的滑移副本常让晶格搜索报带心格。带心平移对不上时应按矩形格判成 p4g。"""
    cell, _ = cell_for("p4g", 5)
    assert sym.half_shift_score(sym._standardize(cell)) < 0.9
    assert sym.wallpaper(cell, "centered", consistency=1.0).group == "p4g"


def test_unclear_scores_leave_group_empty():
    cell, kind = cell_for("pm", 2)
    # 一致性很低时阈值落到下限；把阈值压到某个操作得分附近，群名应当留空
    found = sym._probe(
        sym._standardize(cell),
        np.array([1.0, 1.0]),
        sym.lattice_basis(96, 128, kind),
        np.array([48.0, 64.0]),
    )
    near = min(f.score for f in found if f.score > sym.THRESHOLD + 0.01)
    res = sym.wallpaper(cell, kind, consistency=near + sym.BELOW_CONSISTENCY + 0.01)
    assert res.group is None


def rosette_image(n: int, dihedral: bool, seed: int = 0, size: int = 300) -> np.ndarray:
    rng = np.random.default_rng(seed)
    blobs = [
        (rng.uniform(30, 120), rng.uniform(0, 2 * np.pi / n), rng.uniform(6, 14))
        for _ in range(3)
    ]
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float64)
    c = (size - 1) / 2 + np.array([7.0, -5.0])  # 故意不放在正中
    img = np.full((size, size), 240.0)
    for r, t, s in blobs:
        for k in range(n):
            for sign in (1, -1) if dihedral else (1,):
                a = sign * t + 2 * np.pi * k / n
                bx, by = c[0] + r * np.cos(a), c[1] + r * np.sin(a)
                img -= 180 * np.exp(-((xs - bx) ** 2 + (ys - by) ** 2) / (2 * s * s))
    return np.clip(img, 0, 255).astype(np.uint8)


@pytest.mark.parametrize("n", [2, 3, 4, 5, 6, 7, 8])
@pytest.mark.parametrize("dihedral", [False, True])
def test_rosette_order_and_mirror(n, dihedral):
    img = cv2.cvtColor(rosette_image(n, dihedral, seed=n), cv2.COLOR_GRAY2BGR)
    res = sym.rosette(img)
    assert res is not None
    assert res.group == f"{'D' if dihedral else 'C'}{n}"
    np.testing.assert_allclose(res.center, [149.5 + 7, 149.5 - 5], atol=2.5)
    mirrors = [op for op in res.ops if op["type"] == "mirror"]
    assert len(mirrors) == (n if dihedral else 0)


def test_blank_image_is_not_a_rosette():
    assert sym.rosette(np.full((200, 200, 3), 230, np.uint8)) is None


# ---------- 接口 ----------


@pytest.fixture
def api(make_client):
    from app import routers as real_routers

    return make_client(routers=real_routers)


def _png(img: np.ndarray) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


def test_api_wallpaper_symmetry_in_work_coordinates(api):
    from app.core.contracts import contract_errors

    cell, _ = cell_for("p4m", 7)
    tile = np.tile(cell.astype(np.uint8), (6, 8))
    img = cv2.cvtColor(tile, cv2.COLOR_GRAY2BGR)
    body = api.post(
        "/api/analyze", files={"file": ("p.png", _png(img), "image/png")}
    ).json()
    assert contract_errors("analysis", body) == []
    sym_out = body["symmetry"]
    assert sym_out["group"] == "p4m"
    w, h = body["image"]["width"], body["image"]["height"]
    work = tile.astype(np.float32)
    for op in sym_out["ops"]:
        if "center" not in op:
            continue
        cx, cy = op["center"]
        assert 0 <= cx <= w and 0 <= cy <= h  # 放在工作图里面，X 光能直接画
        if op["type"] == "rot4":
            moved = _transform(work, sym.rotation(90), np.array([cx, cy]))
            m = 100  # 只比中间，避开图边
            assert _ncc(work[m:-m, m:-m], moved[m:-m, m:-m]) > 0.9


@pytest.mark.parametrize("equal_luma", [False, True])
def test_api_single_rosette(api, equal_luma):
    from app.core.contracts import contract_errors

    gray = rosette_image(6, True, seed=6, size=400)
    img = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    if equal_luma:
        # 两色的灰度均为 59，晶格搜索没有方向信息，团花仍可从原色辨认。
        img[gray < 100] = [0, 0, 196]
        img[gray >= 100] = [0, 100, 0]
        assert np.all(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) == 59)
    body = api.post(
        "/api/analyze", files={"file": ("r.png", _png(img), "image/png")}
    ).json()
    assert contract_errors("analysis", body) == []
    assert body["composition"] == "rosette"
    assert body["lattices"] == [] and body["cell"] is None
    assert body["symmetry"]["group"] == "D6"
    assert [op["type"] for op in body["symmetry"]["ops"]].count("mirror") == 6


# ---------- 六角格：p3、p3m1、p31m、p6、p6m ----------
# 循环单元是六角格的矩形超单元，宽 w、高 round(√3 w)，和解纹实际给出的单元一样
# 有取整误差。群操作写成绕原点的笛卡儿线性变换，镜像轴方向按度数给。

HEX_POINT = {
    "p3": ([0, 120, 240], []),
    "p6": ([0, 60, 120, 180, 240, 300], []),
    # p31m 的镜像沿最短格向量，部分 3 次中心落在镜像轴外。
    "p31m": ([0, 120, 240], [0, 60, 120]),
    # p3m1 的镜像垂直于最短格向量，所有 3 次中心都在镜像上
    "p3m1": ([0, 120, 240], [30, 90, 150]),
    "p6m": ([0, 60, 120, 180, 240, 300], [0, 30, 60, 90, 120, 150]),
}


def hex_cell(group: str, seed: int = 0, w: int = 112, blur: float = 1.0):
    h = round(w * np.sqrt(3))
    f = field((w, h), seed)
    f = cv2.GaussianBlur(np.tile(f, (3, 3)), (0, 0), blur)[h : 2 * h, w : 2 * w]
    # 带心平移：六角格是带心的矩形格
    f = (f + np.roll(f, (h // 2, w // 2), axis=(0, 1))) / 2
    rots, mirrors = HEX_POINT[group]
    lins = [sym.rotation(d) for d in rots] + [sym.reflection(d) for d in mirrors]
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    acc = np.zeros_like(f)
    for lin in lins:
        mx = lin[0, 0] * xs + lin[0, 1] * ys
        my = lin[1, 0] * xs + lin[1, 1] * ys
        acc += cv2.remap(
            f,
            np.mod(mx, w).astype(np.float32),
            np.mod(my, h).astype(np.float32),
            cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_WRAP,
        )
    img = acc / len(lins)
    return ((img - img.min()) / (img.max() - img.min()) * 255).astype(np.float32)


@pytest.mark.parametrize("group", list(HEX_POINT))
def test_hex_groups(group):
    for seed, w, blur in ((0, 112, 1.0), (1, 150, 0.6), (2, 180, 0.5)):
        res = sym.wallpaper(hex_cell(group, seed, w, blur), "hex", consistency=0.99)
        assert res.group == group, (seed, res.group, res.confidence)
        assert res.order == (6 if group.startswith("p6") else 3)


def test_similar_half_turn_does_not_hide_threefold_symmetry():
    # 叠加一份弱的半转副本，模拟相邻细节近似、但没有真正六次对称的单元。
    # 双线性插值会把细节差异抹平，使半转得分落到判别阈值的模糊区。
    cell = hex_cell("p31m", seed=3, w=150, blur=0.5)
    half_turn = np.roll(cell[::-1, ::-1], (1, 1), axis=(0, 1))
    result = sym.wallpaper(cell + 0.34 * half_turn, "hex", consistency=0.99)
    assert result.group == "p31m"
    assert not any(op["type"] in {"rot2", "rot6"} for op in result.ops)


@pytest.mark.parametrize("group", ["p31m", "p3m1"])
def test_hex_centers_and_mirrors_leave_pattern_invariant(group):
    cell = hex_cell(group, 1, w=150, blur=0.6)
    res = sym.wallpaper(cell, "hex", consistency=0.99)
    assert res.group == group
    centers = [op for op in res.ops if op["type"] == "rot3"]
    mirrors = [op for op in res.ops if op["type"] == "mirror"]
    assert centers and mirrors
    assert {
        round(np.degrees(np.arctan2(*op["axis"]["dir"][::-1])) % 180) for op in mirrors
    } == set(HEX_POINT[group][1])
    for op in centers:
        moved = _transform(cell, sym.rotation(120), np.asarray(op["center"]))
        assert _ncc(cell, moved) > 0.9, op
    for op in mirrors:
        d = np.asarray(op["axis"]["dir"])
        lin = sym.reflection(np.degrees(np.arctan2(d[1], d[0])))
        moved = _transform(cell, lin, np.asarray(op["axis"]["point"]))
        assert _ncc(cell, moved) > 0.9, op

    # p31m 有不在镜像上的 3 次中心，p3m1 的 3 次中心全在镜像上。
    # 中心已折回单元内，穿过单元的镜像轴都列出来了，直接量到轴的距离。
    def on_mirror(c: np.ndarray) -> bool:
        for op in mirrors:
            d, p = np.asarray(op["axis"]["dir"]), np.asarray(op["axis"]["point"])
            if abs((c - p) @ np.array([-d[1], d[0]])) < 2:
                return True
        return False

    off = [op for op in centers if not on_mirror(np.asarray(op["center"]))]
    assert bool(off) == (group == "p31m")
