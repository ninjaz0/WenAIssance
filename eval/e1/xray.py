"""把对称判别给出的旋转中心和镜像、滑移轴画在工作图上，供人工核对位置（12/16 验收项）。

用法（仓库根目录）：
    uv run --project services/vision python eval/e1/xray.py var/eval/e1/dev/p4m-00.png var/eval/e1/dev/d6-01.png

每张图输出 `var/eval/e1/xray/<文件名>.png`：
- 旋转中心：2 次菱形、3 次三角、4 次方块、6 次六边形
- 镜像轴：实线；滑移轴：虚线
- 标题写群名和把握
"""

import json
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "vision"))

from fastapi.testclient import TestClient  # noqa: E402

from app.core.settings import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

OUT = ROOT / "var" / "eval" / "e1" / "xray"
COLORS = {2: (40, 160, 40), 3: (200, 80, 40), 4: (40, 40, 220), 6: (160, 40, 160)}


def polygon(img, center, n, r, color):
    start = np.pi / 4 if n == 4 else -np.pi / 2
    if n == 2:
        n, start = 4, 0.0  # 菱形
    pts = [
        (
            center[0] + r * np.cos(start + 2 * np.pi * i / n),
            center[1] + r * np.sin(start + 2 * np.pi * i / n),
        )
        for i in range(n)
    ]
    cv2.fillPoly(img, [np.int32(np.round(pts))], color)
    cv2.polylines(img, [np.int32(np.round(pts))], True, (255, 255, 255), 1)


def dashed(img, p0, p1, color, thick, dash=10):
    p0, p1 = np.array(p0, float), np.array(p1, float)
    length = np.linalg.norm(p1 - p0)
    for s in np.arange(0, length, 2 * dash):
        a = p0 + (p1 - p0) * s / length
        b = p0 + (p1 - p0) * min(s + dash, length) / length
        cv2.line(img, tuple(np.int32(a)), tuple(np.int32(b)), color, thick)


def draw(work: np.ndarray, an: dict) -> np.ndarray:
    img = work.copy()
    h, w = img.shape[:2]
    diag = float(np.hypot(w, h))
    thick = max(1, round(max(w, h) / 500))
    sym = an["symmetry"] or {"group": None, "confidence": 0, "ops": []}
    for op in sym["ops"]:
        if "axis" in op:
            p = np.array(op["axis"]["point"])
            d = np.array(op["axis"]["dir"])
            a, b = p - d * diag, p + d * diag
            if op["type"] == "mirror":
                cv2.line(
                    img, tuple(np.int32(a)), tuple(np.int32(b)), (0, 0, 230), thick
                )
            else:
                dashed(img, a, b, (0, 150, 255), thick)
    r = max(5, round(max(w, h) / 90))
    for op in sym["ops"]:
        if "center" in op:
            n = int(op["type"][3:])
            polygon(img, op["center"], n, r, COLORS[n])
    title = f"{an['composition']} {sym['group'] or '?'} conf {sym['confidence']}"
    cv2.rectangle(img, (0, 0), (w, 28), (255, 255, 255), -1)
    cv2.putText(img, title, (6, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 1)
    return img


def main(argv=None) -> int:
    paths = [Path(p) for p in (argv if argv is not None else sys.argv[1:])]
    if not paths:
        print(__doc__)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    settings = Settings(var_dir=OUT / "service")
    client = TestClient(create_app(settings), raise_server_exceptions=False)
    for path in paths:
        resp = client.post(
            "/api/analyze", files={"file": (path.name, path.read_bytes(), "image/png")}
        )
        if resp.status_code != 200:
            print(f"{path.name}：HTTP {resp.status_code} {resp.text[:200]}")
            continue
        an = resp.json()
        work = cv2.imread(str(settings.files_dir / "work" / f"{an['id']}.png"))
        out = OUT / f"{path.stem}.png"
        cv2.imwrite(str(out), draw(work, an))
        sym = an["symmetry"] or {}
        kinds = sorted({op["type"] for op in sym.get("ops", [])})
        print(
            f"{path.name}：{an['composition']} {sym.get('group')} 操作 {len(sym.get('ops', []))} 个 {kinds} → {out}"
        )
        (OUT / f"{path.stem}.json").write_text(
            json.dumps(sym, ensure_ascii=False, indent=1), "utf-8", newline="\n"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
