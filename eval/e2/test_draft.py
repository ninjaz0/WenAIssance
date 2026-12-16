"""离线回归测试。用临时图片代替馆藏图，保留解码、逐像素比较和报告流程。"""

import json
from pathlib import Path
from subprocess import CompletedProcess

import cv2
import httpx
import numpy as np
import pytest

import draft


@pytest.fixture
def batch(tmp_path, monkeypatch):
    root = tmp_path / "中文路径"
    folder = root / "eval" / "e2"
    folder.mkdir(parents=True)
    monkeypatch.setattr(draft, "ROOT", root)
    monkeypatch.setattr(draft.e2, "ROOT", root)
    monkeypatch.setattr(draft.e2, "OUT", folder)
    monkeypatch.setattr(draft, "OUT", folder / "drafts")
    files = folder / "service" / "files"
    (files / "work").mkdir(parents=True)
    image = np.zeros((100, 100, 3), dtype=np.uint8)
    png = cv2.imencode(".png", image)[1].tobytes()
    (root / "原图.png").write_bytes(png)
    (files / "单元.png").write_bytes(png)
    (files / "work" / "an_test.png").write_bytes(png)

    def run(samples, *, pixels=0):
        items = [{"id": f"met:{i}"} for i in range(len(samples))]
        (folder / "curated.json").write_text(json.dumps({"images": items}), "utf-8")
        manifest = {i["id"]: {"image_file": "原图.png"} for i in items}
        monkeypatch.setattr(draft.e2, "load_manifest", lambda: manifest)
        replies = iter(samples)

        def post(*args, **kwargs):
            kind = next(replies)
            if kind == "http":
                return httpx.Response(422)
            href = "/files/缺图.png" if kind == "missing" else "/files/单元.png"
            cell = None if kind == "work" else {"image": href}
            motif = {
                "kind": "raster",
                "href": href if cell else "/files/work/an_test.png",
            }
            return httpx.Response(
                200,
                json={
                    "id": "an_test",
                    "px_per_mm": 4,
                    "cell": cell,
                    "wenpu_draft": {"motifs": {"main": motif}},
                },
            )

        def cli(*args):
            if args[0] == "render":
                tile = np.full_like(image, 12)
                tile.reshape(-1, 3)[:pixels] = 13
                Path(args[-1]).write_bytes(cv2.imencode(".png", tile)[1].tobytes())
            return CompletedProcess(args, 0, stdout="[]", stderr="")

        monkeypatch.setattr(draft.TestClient, "post", post)
        monkeypatch.setattr(draft, "wenpu", cli)
        code = draft.main([])
        return code, json.loads((draft.OUT / "report.json").read_text("utf-8"))

    return run


@pytest.mark.parametrize("pixels, expected", [(7500, True), (7501, False)])
def test_unrounded_threshold(batch, pixels, expected, capsys):
    code, (row,) = batch(["cell"], pixels=pixels)
    assert f"{row['similarity']:.4f}" == "0.9500"
    assert (row["similarity"] >= 0.95) is expected
    assert row["passed"] is expected
    assert code == (0 if expected else 1)
    assert ("<0.9500" in capsys.readouterr().out) is not expected


def test_work_is_separate_from_cell(batch, capsys):
    code, rows = batch(["cell", "work"])
    assert code == 0
    assert [r["ref_kind"] for r in rows] == ["cell", "work"]
    text = capsys.readouterr().out
    assert "循环单元 1/1" in text
    assert "工作图兜底 1/1" in text


def test_all_fallbacks_fail_acceptance(batch):
    code, rows = batch(["work", "work"])
    assert all(row["passed"] for row in rows)
    assert code == 1


def test_failures_are_recorded_and_batch_continues(batch):
    code, rows = batch(["http", "missing", "cell"])
    assert code == 1
    assert [r["id"] for r in rows] == ["met:0", "met:1", "met:2"]
    assert rows[0]["http_status"] == 422 and rows[0]["error"]
    assert rows[0]["ref_kind"] is None
    assert "缺图.png" in rows[1]["error"]
    assert rows[1]["ref_kind"] == "cell"
    assert [r["passed"] for r in rows] == [False, False, True]
