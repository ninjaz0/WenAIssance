"""弱纹理回归实验：合成正例应找对晶格，反例不应给出二维晶格。

四类场景：低对比、少重复、斜向条纹、局部小织纹。每张图走完整的 POST /api/analyze，
正例按第一候选记“OK、次选、错、漏检”，反例记“OK(无)、误报”。全是合成图，只用来对比
改动前后，不能当作真实文物图的成绩。按 same_lattice 默认容差 0.08 判定。
6 像素细格低于最小花回尺寸，保留为能力边界。细格叠花时以原图的大花为目标，
把细格视为干扰，不要求干扰本身也按大花周期重复。

用法（仓库根目录）：
    uv run --project services/vision python services/vision/experiments/weak.py [输出 txt]
"""

import json
import sys
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from fastapi.testclient import TestClient  # noqa: E402

from app import routers as real_routers  # noqa: E402
from app.core.settings import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from tests.synth import (  # noqa: E402
    low_contrast_cell,
    pattern,
    row_bands,
    same_lattice,
    tiled_texture,
)

SIZE = (560, 480)


def _png(img) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


def low_contrast(img, c, seed):
    """把反差压到原来的 c 倍，再加织物噪声。"""
    f = img.astype(np.float32)
    m = f.mean(axis=(0, 1))
    f = m + (f - m) * c + np.random.default_rng(seed).normal(0, 3, f.shape)
    return np.clip(f, 0, 255).astype(np.uint8)


def stripes(angle, period, size=(400, 320), seed=0):
    y, x = np.indices(size[::-1])
    t = np.deg2rad(angle)
    u = x * np.cos(t) + y * np.sin(t)
    g = 125 + 70 * np.sin(2 * np.pi * u / period)
    g += np.random.default_rng(seed).normal(0, 4, u.shape)
    return np.clip(g, 0, 255).astype(np.uint8)


def noise_texture(size, sigma, seed):
    g = np.random.default_rng(seed).integers(0, 255, size[::-1]).astype(np.float32)
    g = cv2.GaussianBlur(g, (0, 0), sigma)
    g = (g - g.mean()) / g.std() * 30 + 128
    return np.clip(g, 0, 255).astype(np.uint8)


def weave(size, seed, period=6):
    """平纹似的细格，晶格 (period, 0)、(period/2, period/2)。"""
    y, x = np.indices(size[::-1])
    # 整数取模避免正弦波在过零点因浮点舍入破坏周期。
    sx = np.where(x % period < period // 2, 1, -1)
    sy = np.where(y % period < period // 2, 1, -1)
    g = 128 + 25 * sx * sy + np.random.default_rng(seed).normal(0, 6, x.shape)
    return np.clip(g, 0, 255).astype(np.uint8)


def cases():
    """逐个产出 (类别, 名称, 图, 真值 (a, b) 或 None)。"""
    for seed in (1, 2, 3):
        img, a, b = pattern((110, 0), (0, 95), size=SIZE, seed=seed)
        for c in (0.3, 0.15, 0.08):
            yield "低对比", f"pattern c{c} s{seed}", low_contrast(img, c, seed), (a, b)
        cell = np.tile(low_contrast_cell(seed=seed), (3, 4, 1))
        yield "低对比", f"lowcell s{seed}", cell, ((130, 0), (0, 160))
        # 少重复：每个方向约 2–2.5 个周期
        for pa, pb, size in [
            ((200, 0), (0, 180), (450, 400)),
            ((210, 0), (105, 170), (480, 380)),
            ((0, 160), (230, 0), (500, 360)),
        ]:
            img, a, b = pattern(pa, pb, size=size, seed=seed)
            yield "少重复", f"pattern {pa}{pb} {size} s{seed}", img, (a, b)
        for pa, pb in [((90, 0), (0, 350)), ((0, 350), (90, 0)), ((120, 0), (40, 300))]:
            size = (560, 760) if pa[0] else (760, 560)
            gray = tiled_texture(pa, pb, size, seed)
            yield "少重复", f"texture {pa}{pb} s{seed}", gray, (pa, pb)
        # 斜条纹和逐行变化的横带：只有单向重复，是反例
        for angle in (5, 15, 30, 45, 60):
            gray = stripes(angle, 28 + 4 * seed, seed=seed)
            yield "斜条纹", f"stripe {angle}° s{seed}", gray, None
        yield "斜条纹", f"rowbands s{seed}", row_bands(90, SIZE, seed=seed), None
        # 条纹底上的二维花纹：条纹周期整除花回，合成图仍严格周期
        img, a, b = pattern((100, 0), (0, 90), size=SIZE, seed=seed)
        st = stripes(0, 25, size=SIZE, seed=seed)[..., None].astype(np.float32)
        mix = np.clip(img.astype(np.float32) * 0.6 + st * 0.4, 0, 255).astype(np.uint8)
        yield "斜条纹", f"pattern+stripe s{seed}", mix, (a, b)
        # 局部小织纹：随机纹理是反例；细格的真值是细格本身
        for sigma in (3, 8):
            gray = noise_texture(SIZE, sigma, seed)
            yield "局部织纹", f"noise σ{sigma} s{seed}", gray, None
        yield "局部织纹", f"weave6 s{seed}", weave(SIZE, seed), ((6, 0), (3, 3))
        # 细格叠在大花纹上：真值是大花纹
        img, a, b = pattern((140, 0), (0, 120), size=SIZE, seed=seed)
        wv = (weave(SIZE, seed)[..., None].astype(np.float32) - 128) * 0.8
        mix = np.clip(img.astype(np.float32) * 0.7 + wv, 0, 255).astype(np.uint8)
        yield "局部织纹", f"pattern+weave s{seed}", mix, (a, b)


def judge(lats, truth) -> str:
    if truth is None:
        return "OK(无)" if not lats else f"误报 {lats[0]['a']},{lats[0]['b']}"
    ta, tb = (np.asarray(v, float) for v in truth)
    if not lats:
        return "漏检"
    if same_lattice(ta, tb, lats[0]["a"], lats[0]["b"]):
        return "OK"
    first = f"{lats[0]['a']},{lats[0]['b']}"
    if any(same_lattice(ta, tb, lat["a"], lat["b"]) for lat in lats):
        return f"次选 {first}"
    return f"错 {first}"


def run(api: TestClient) -> str:
    lines, summary = [], {}
    for category, name, img, truth in cases():
        t = time.perf_counter()
        files = {"file": ("x.png", _png(img), "image/png")}
        response = api.post("/api/analyze", files=files)
        response.raise_for_status()
        body = response.json()
        result = judge(body["lattices"], truth)
        tally = summary.setdefault(category, {})
        tally[result.split()[0]] = tally.get(result.split()[0], 0) + 1
        elapsed = time.perf_counter() - t
        lines.append(
            f"{category}\t{name}\t{result}\t{elapsed:.2f}s\t{body.get('composition')}"
        )
    lines.append(json.dumps(summary, ensure_ascii=False))
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        app = create_app(Settings(var_dir=Path(tmp) / "var"), routers=real_routers)
        with TestClient(app) as api:
            text = run(api)
    if len(argv) > 1:
        Path(argv[1]).write_text(text, encoding="utf-8", newline="\n")
    print(text, end="")


if __name__ == "__main__":
    main(sys.argv)
