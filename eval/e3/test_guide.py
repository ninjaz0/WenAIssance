"""独立标注页的往返测试。只使用临时合成图。"""

import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

import cv2
import numpy as np
import pytest

import agree
import guide
import samples


def example(folder, keys=("e3", "e2", "f2"), *, supplement=False):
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
    guide.build(
        {k: pairs for k in keys}, {"test": "测试纹"}, folder, supplement=supplement
    )


def test_supplement_preserves_original_package(tmp_path):
    example(tmp_path, ("e3",))
    original = tmp_path / "label-e3.zip"
    before = original.read_bytes()
    example(tmp_path, ("e3",), supplement=True)
    assert original.read_bytes() == before
    with ZipFile(tmp_path / "label-e3-supplement.zip") as archive:
        assert set(archive.namelist()) == {
            "index.html",
            "e3/sample-0.png",
            "e3/sample-1.png",
        }
        archive.extract("index.html", tmp_path)
    subprocess.run(
        [
            "node",
            Path(__file__).with_name("guide") / "check.mjs",
            tmp_path,
            "--supplement",
        ],
        check=True,
    )


def test_supplement_checks_and_downloads_only_extra_images(monkeypatch, tmp_path):
    extra = samples.read_lines(samples.HERE / "supplement.jsonl")
    expected = {item["id"] for item in extra}
    assert len(expected) == 4
    original = samples.read_lines(samples.HERE / "candidates.jsonl")
    assert expected.isdisjoint(r["id"] for r in original)
    checked = []

    def check_images(rows, refs, download):
        assert download
        checked.extend(r["id"] for r in rows)

    monkeypatch.setattr(samples, "check_images", check_images)
    rows, _ = guide.motif_rows(supplement=True, download=True)
    assert set(checked) == expected == {r["id"] for r, _ in rows}
    for row, _ in rows:
        assert {"suggested_label", "note", "basis"}.isdisjoint(row)

    # 已在原清单中的图即使元数据合法，也不能进入另一批次。
    (tmp_path / "candidates.jsonl").write_bytes(
        (samples.HERE / "candidates.jsonl").read_bytes()
    )
    (tmp_path / "supplement.jsonl").write_text(
        json.dumps(original[0]), encoding="utf-8"
    )
    monkeypatch.setattr(samples, "HERE", tmp_path)
    with pytest.raises(ValueError, match="重复"):
        guide.motif_rows(supplement=True)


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
