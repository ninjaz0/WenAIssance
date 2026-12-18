"""独立标注页的往返测试。只使用临时合成图。"""

import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

import cv2
import numpy as np

import agree
import guide


def example(folder, keys=("e3", "e2", "f2")):
    pairs = []
    for n in range(2):
        path = folder / f"sample-{n}.png"
        img = np.full((200, 400, 3), 235, np.uint8)
        for y in (50, 150):
            for x in (100, 200, 300):
                cv2.circle(img, (x, y), 9, (40, 60, 180), -1)
        path.write_bytes(cv2.imencode(".png", img)[1].tobytes())
        pairs.append(
            (
                {
                    "id": f"test:{n}",
                    "title": '测试题名 "</script>"',
                    "work": [400, 200],
                    "url": "https://example.org/",
                },
                path,
            )
        )
    guide.build({k: pairs for k in keys}, {"test": "测试纹"}, folder)


def test_e3_only_preserves_full_guide(tmp_path):
    page = tmp_path / "index.html"
    page.write_bytes(b"original")
    example(tmp_path, ("e3",))
    assert page.read_bytes() == b"original"
    assert not (tmp_path / "e3").exists()
    assert list(tmp_path.glob("*.zip")) == [tmp_path / "label-e3.zip"]
    with ZipFile(tmp_path / "label-e3.zip") as archive:
        assert set(archive.namelist()) == {
            "index.html",
            "e3/sample-0.png",
            "e3/sample-1.png",
        }


def test_standalone_guide(tmp_path):
    (tmp_path / "private.csv").write_text("private", encoding="utf-8")
    example(tmp_path)
    for name, keys in [
        ("label-guide", {"e2", "e3", "f2"}),
        ("label-e3", {"e3"}),
        ("label-e2-f2", {"e2", "f2"}),
    ]:
        with ZipFile(tmp_path / f"{name}.zip") as archive:
            assert archive.testzip() is None
            assert set(archive.namelist()) == {"index.html"} | {
                f"{k}/sample-{n}.png" for k in keys for n in range(2)
            }
            assert b"private.csv" not in archive.read("index.html")
    subprocess.run(
        ["node", Path(__file__).with_name("guide") / "check.mjs", tmp_path], check=True
    )
    author, rows = agree.read_review(
        tmp_path / "e3.csv", {"test:0", "test:1"}, {"test"}
    )
    assert author == "测试甲"
    assert rows["test:0"]["region"] == "中央"
    assert rows["test:0"]["evidence"] == '测试题名 "</script>"'
    assert rows["test:0"]["decision"] == "keep"
    assert rows["test:1"]["decision"] == ""
    record = json.loads((tmp_path / "e2.jsonl").read_bytes())
    assert record["id"] == "test:0" and record["annotator"] == "测试甲"
    assert record["status"] == "ok" and record["work"] == [400, 200]
    assert record["a"] == [100, 0] and record["b"] == [0, 100]
    assert record["span"] == [2, 1]
