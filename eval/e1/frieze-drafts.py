"""逐张核对 E1 带饰经解纹传到纹谱引擎后的渲染。未检出的样本另记。"""

import json
import subprocess
import tempfile
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from benchmark import BASE, CONDITIONS, ROOT, sample
from run import dataset
from app.core.cache import engine_fingerprint
from app.core.settings import Settings
from app.main import create_app

RENDER = ROOT / "services" / "vision" / "tests" / "render-frieze.mjs"


def compare(folder, samples):
    (folder / "samples.json").write_text(json.dumps(samples), encoding="utf-8")
    subprocess.run(["node", RENDER, folder], check=True)
    for i, result in enumerate(samples):
        raw = (folder / f"render-{i}.png").read_bytes()
        rendered = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_UNCHANGED)
        raw = (folder / result["cell"]["image"].lstrip("/")).read_bytes()
        cell = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if rendered.shape != (*cell.shape[:2], 4):
            raise ValueError(f"第 {i + 1} 份草稿的渲染尺寸或通道数不符")
        diff = cv2.absdiff(cell, rendered[:, :, :3])
        yield {
            "opaque": bool(rendered[:, :, 3].min() == 255),
            "similarity": 1 - float(diff.mean()) / 255,
        }


def evaluate(folder, labels):
    rows, samples, detected = [], [], []
    with TestClient(create_app(Settings(var_dir=folder))) as client:
        for condition in CONDITIONS:
            for label in labels:
                if label["composition"] != "frieze":
                    continue
                mime, data = sample(label["id"], condition)
                response = client.post(
                    "/api/analyze", files={"file": ("sample", data, mime)}
                )
                response.raise_for_status()
                result = response.json()
                row = {
                    "id": label["id"],
                    "condition": condition,
                    "expected": label["group"],
                    "composition": result["composition"],
                    "group": (result["symmetry"] or {}).get("group"),
                }
                rows.append(row)
                if row["composition"] == "frieze":
                    samples.append(result)
                    detected.append(row)
    for row, metrics in zip(detected, compare(folder, samples), strict=True):
        row.update(metrics)
    return rows


def main():
    cv2.setNumThreads(1)
    labels, fingerprint = dataset()
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        rows = evaluate(Path(tmp), labels)
    output = BASE / "frieze-drafts.json"
    report = {"dataset": fingerprint, "engine": engine_fingerprint(), "rows": rows}
    output.write_text(json.dumps(report, indent=2) + "\n", "utf-8", newline="\n")
    passed = True
    for condition in CONDITIONS:
        batch = [r for r in rows if r["condition"] == condition]
        found = [r for r in batch if "similarity" in r]
        count = sum(r["opaque"] and r["similarity"] >= 0.95 for r in found)
        print(
            f"{condition} 检出 {len(found)}/{len(batch)}，渲染通过 {count}/{len(found)}"
        )
        passed &= bool(found) and count == len(found)
    print(output)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
