"""破坏测试：按 PLAN 附录 A 的做法重建 12/13 的实验（原始代码已丢失，见 README）。

每张图破坏 20% 的面积，分两种情况：
- 已知破损：破损范围作为掩膜交给算法，相当于用户涂抹了破损区；
- 未知破损：模拟污渍，不给掩膜，靠异常像素迭代剔除。

记录三件事：
1. 晶格是否不变：破坏后的第一候选和未破坏时的第一候选是不是同一个晶格；
2. 破损区像素误差：把循环单元平铺回原位，与未破坏的原图比平均绝对误差，
   对照 OpenCV 自带的修补算法（Telea，给它真实的破损掩膜）；
3. 异常像素迭代的作用：未知破损时，迭代 0 轮和 2 轮的破损区误差。

用法（仓库根目录，先按 eval/e2 的说明准备好精选图）：
    uv run --project services/vision python services/vision/experiments/damage.py

结果表打印到终端，并写到 var/experiments/damage/results.json；每次运行的对照图也在该目录。
"""

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))

from app.vision.cell import (  # noqa: E402
    cell_shear,
    normalize,
    rotate,
    rotation_affine,
    stack_cell,
)
from app.vision.imageio import decode, to_work  # noqa: E402
from app.vision.lattice import search  # noqa: E402

OUT = ROOT / "var" / "experiments" / "damage"
# 12/13 走通、现在第一候选也正确的 3 张（eval/e2/notes.md）
IMAGES = ["met:69767", "met:39740", "met:70998"]
SEEDS = [1, 2, 3]
DAMAGE = 0.2
HOLE = (150, 165, 175)  # 已知破损：补成素色，相当于残缺处衬了底布


def same_lattice(a1, b1, a2, b2, tol: float = 0.08) -> bool:
    """两组基向量是否张成同一个晶格（与 tests/synth.py 同一判据）。"""
    t = np.array([a1, b1], float)
    f = np.array([a2, b2], float)
    try:
        m = t @ np.linalg.inv(f)
    except np.linalg.LinAlgError:
        return False
    r = np.round(m)
    return bool(np.abs(m - r).max() < tol and abs(round(np.linalg.det(r))) == 1)


def load_work(item: dict, manifest: dict) -> np.ndarray:
    rec = manifest[item["id"]]
    path = ROOT / rec["image_file"]
    if not path.exists():
        raise FileNotFoundError(
            f"缺图 {path}，先运行 uv run data/refs/fetch-met.py --ids {item['id'][4:]}"
        )
    work, _ = to_work(decode(path.read_bytes()), item["roi"])
    return work


def blobs(shape: tuple[int, int], frac: float, rng) -> np.ndarray:
    """不规则斑块组成的破损掩膜，面积约 frac。"""
    h, w = shape
    mask = np.zeros((h, w), np.uint8)
    while mask.mean() / 255 < frac:
        cx, cy = rng.uniform(0, w), rng.uniform(0, h)
        r = rng.uniform(0.04, 0.10) * min(w, h)
        n = 9
        ang = np.sort(rng.uniform(0, 2 * np.pi, n))
        rad = r * rng.uniform(0.6, 1.3, n)
        pts = np.stack([cx + rad * np.cos(ang), cy + rad * np.sin(ang)], 1)
        cv2.fillPoly(mask, [pts.astype(np.int32)], 255)
    return mask > 0


def stain(work: np.ndarray, region: np.ndarray, rng) -> np.ndarray:
    """模拟污渍：变暗、偏黄褐，边缘柔和，保留一点底下的纹理。"""
    soft = cv2.GaussianBlur(region.astype(np.float32), (0, 0), 3)
    tint = np.array([40, 75, 100], np.float32) * rng.uniform(0.8, 1.2)
    img = work.astype(np.float32)
    mixed = 0.25 * img + 0.75 * tint
    out = img * (1 - soft[..., None]) + mixed * soft[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


def tile_back(cell: np.ndarray, rc, shape: tuple[int, int]) -> np.ndarray:
    """把循环单元按 stack_cell 的块位置铺满旋转后的画布，再转回工作图坐标。"""
    m, (rw, rh) = rotation_affine(shape, rc.angle_deg)
    cw, ch = float(rc.u[0]), float(rc.v[1])
    ys, xs = np.mgrid[0:rh, 0:rw].astype(np.float32)
    j = np.floor(ys / ch)
    # 精确花回取块时逐行按整像素剪切（cell_shear），回铺时同样处理
    shear = cell_shear(rc)
    xr = xs - j * float(rc.v[0]) - np.round(shear * np.floor(ys - j * ch))
    i = np.floor(xr / cw)
    map_x = (xr - i * cw).astype(np.float32)
    map_y = (ys - j * ch).astype(np.float32)
    canvas = cv2.remap(cell, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    inv = cv2.invertAffineTransform(m)
    h, w = shape
    return cv2.warpAffine(canvas, inv, (w, h), flags=cv2.INTER_LINEAR)


def reconstruct(img, mask, lat, rounds: int) -> np.ndarray:
    rc = normalize(lat.a, lat.b, img.shape[:2])
    rimg, rmask = rotate(img, mask, rc.angle_deg)
    res = stack_cell(rimg, rmask, rc, rounds=rounds)
    return tile_back(res["cell"], rc, img.shape[:2])


def align(pred: np.ndarray, clean: np.ndarray, keep: np.ndarray) -> np.ndarray:
    """平铺图和原图之间可能差一个小平移（配准误差），在未破损区上找最佳平移再比。"""
    g1 = cv2.cvtColor(pred, cv2.COLOR_BGR2GRAY).astype(np.float32)
    g2 = cv2.cvtColor(clean, cv2.COLOR_BGR2GRAY).astype(np.float32)
    w = keep.astype(np.float32)
    (dx, dy), _ = cv2.phaseCorrelate(g2 * w, g1 * w)
    if abs(dx) > 4 or abs(dy) > 4:
        return pred
    t = np.float32([[1, 0, -dx], [0, 1, -dy]])
    return cv2.warpAffine(
        pred, t, (pred.shape[1], pred.shape[0]), borderMode=cv2.BORDER_REFLECT
    )


def mae(a: np.ndarray, b: np.ndarray, region: np.ndarray) -> float:
    d = np.abs(a.astype(np.float32) - b.astype(np.float32)).mean(axis=2)
    return float(d[region].mean())


def run_one(img_id, clean, base, seed, kind) -> dict:
    rng = np.random.default_rng(seed * 100 + (0 if kind == "known" else 1))
    region = blobs(clean.shape[:2], DAMAGE, rng)
    if kind == "known":
        damaged = clean.copy()
        damaged[region] = HOLE
        mask = (~region).astype(np.uint8)
    else:
        damaged = stain(clean, region, rng)
        mask = np.ones(region.shape, np.uint8)
    gray = cv2.cvtColor(damaged, cv2.COLOR_BGR2GRAY)
    lats, _ = search(gray, mask)
    found = lats[0] if lats else None
    kept = found is not None and same_lattice(base.a, base.b, found.a, found.b)
    row = {
        "image": img_id,
        "seed": seed,
        "kind": kind,
        "damage": round(float(region.mean()), 3),
        "lattice_kept": kept,
        "found": None
        if found is None
        else {"a": np.round(found.a, 1).tolist(), "b": np.round(found.b, 1).tolist()},
    }
    # 像素误差一律用找到的晶格复原，晶格错了误差自然大
    inpaint = cv2.inpaint(damaged, region.astype(np.uint8) * 255, 5, cv2.INPAINT_TELEA)
    row["mae_inpaint"] = round(mae(inpaint, clean, region), 2)
    if found is not None:
        keep = ~region
        ours = align(reconstruct(damaged, mask, found, rounds=2), clean, keep)
        row["mae_ours"] = round(mae(ours, clean, region), 2)
        if kind == "unknown":
            plain = align(reconstruct(damaged, mask, found, rounds=0), clean, keep)
            row["mae_ours_no_iter"] = round(mae(plain, clean, region), 2)
        panel = np.hstack([clean, damaged, ours, inpaint])
        cv2.imwrite(str(OUT / f"{img_id[4:]}-{kind}-{seed}.png"), panel)
    else:
        row["mae_ours"] = None
    return row


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--seeds", type=int, nargs="+", default=SEEDS)
    args = p.parse_args(argv)
    OUT.mkdir(parents=True, exist_ok=True)
    curated = {
        x["id"]: x
        for x in json.loads((ROOT / "eval/e2/curated.json").read_text("utf-8"))[
            "images"
        ]
    }
    manifest = {}
    for line in (ROOT / "data/refs/manifest.jsonl").read_text("utf-8").splitlines():
        if line.strip():
            rec = json.loads(line)
            manifest[rec["id"]] = rec

    rows = []
    for img_id in IMAGES:
        clean = load_work(curated[img_id], manifest)
        gray = cv2.cvtColor(clean, cv2.COLOR_BGR2GRAY)
        lats, _ = search(gray, np.ones(gray.shape, np.uint8))
        if not lats:
            print(f"{img_id} 未破坏时就没有晶格，跳过")
            continue
        for kind in ("known", "unknown"):
            for seed in args.seeds:
                try:
                    rows.append(run_one(img_id, clean, lats[0], seed, kind))
                except Exception as e:  # 单条失败只记原因，不中断整批
                    print(f"{img_id} {kind} 种子 {seed} 失败：{e!r}")
                    rows.append(
                        {
                            "image": img_id,
                            "seed": seed,
                            "kind": kind,
                            "damage": None,
                            "lattice_kept": False,
                            "found": None,
                            "error": repr(e),
                            "mae_inpaint": None,
                            "mae_ours": None,
                        }
                    )

    (OUT / "results.json").write_text(
        json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print(
        "| 图 | 种子 | 破损 | 实际面积 | 晶格不变 | 本方法误差 | 不迭代误差 | OpenCV 修补误差 |"
    )
    print("|---|---:|---|---:|---|---:|---:|---:|")
    names = {"known": "已知", "unknown": "未知"}
    for r in rows:
        print(
            f"| {r['image'][4:]} | {r['seed']} | {names[r['kind']]} "
            f"| {'—' if r['damage'] is None else format(r['damage'], '.0%')} "
            f"| {'是' if r['lattice_kept'] else '否'} | {r['mae_ours'] if r['mae_ours'] is not None else '—'} "
            f"| {r.get('mae_ours_no_iter', '—')} | {r['mae_inpaint'] if r['mae_inpaint'] is not None else '—'} |"
        )
    print()
    for kind in ("known", "unknown"):
        sub = [r for r in rows if r["kind"] == kind]
        kept = sum(r["lattice_kept"] for r in sub)
        wins = sum(
            r["mae_ours"] is not None and r["mae_ours"] < r["mae_inpaint"] for r in sub
        )
        print(
            f"{names[kind]}破损：晶格不变 {kept}/{len(sub)}，像素误差赢 OpenCV {wins}/{len(sub)}"
        )
    unk = [r for r in rows if r["kind"] == "unknown" and r.get("mae_ours_no_iter")]
    better = sum(r["mae_ours"] < r["mae_ours_no_iter"] for r in unk)
    print(f"异常像素迭代：未知破损 {len(unk)} 次里误差降低 {better} 次")
    print(f"对照图在 {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
