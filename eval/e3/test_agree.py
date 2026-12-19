"""离线复核和两人交叉核对。用合成数据测试，不生成正式标注。"""

import csv
import json
import subprocess
from pathlib import Path

import pytest

import agree
import samples


def test_offline_review_round_trip(tmp_path):
    rows = [
        dict(
            id=key,
            image_file="x.jpg",
            title="测试",
            culture="",
            period="",
            accession="",
            holder="",
            url="",
            metadata_url="",
            sha256="0" * 64,
            suggested_label="hidden-label",
            note="hidden-note",
        )
        for key in ["test:1", "test:2"]
    ]
    labels = {"type-a": {"name": "甲"}, "type-b": {"name": "乙"}}
    samples.review_files(rows, labels, tmp_path)
    page = tmp_path / "review.html"
    assert "hidden-label" not in page.read_text("utf-8")
    out = tmp_path / "export.csv"
    subprocess.run(
        ["node", Path(__file__).with_name("review-page-check.mjs"), page, out],
        check=True,
    )
    reviewer, saved = agree.read_review(out, {"test:1", "test:2"}, labels)
    assert reviewer == "复核甲"
    assert saved["test:1"]["evidence"] == '题名含"甲",\n图中可见'
    assert saved["test:1"]["decision"] == "keep"
    assert not saved["test:2"]["decision"]


def write_table(path, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(samples.REVIEW_FIELDS)
        writer.writerows(rows)
    return path


def test_only_agreed_labels_are_kept(tmp_path):
    ids = {"1", "2", "3", "4", "5", "6"}
    a = write_table(
        tmp_path / "a.csv",
        [
            (i, "甲", "p", "左", "示例", "keep" if i not in {"5", "6"} else "reject")
            for i in ids
        ],
    )
    b = write_table(
        tmp_path / "b.csv",
        [
            ("2", "乙", "q", "中心", "示例", "keep"),
            ("1", "乙", "p", "右", "示例", "keep"),
            ("3", "乙", "", "", "模糊", "unsure"),
            ("4", "乙", "p", "", "不完整", "keep"),
            ("5", "乙", "", "", "模糊", "reject"),
            ("6", "", "", "", "", ""),
        ],
    )
    assert agree.compare(a, b, ids, {"p", "q"}) == (
        {"1": "p"},
        ["4", "6"],
        ["2", "3"],
        ["5"],
    )


@pytest.mark.parametrize("name", ["@ALICE", "Ａlice", "Codex", ""])
def test_requires_independent_reviewers(tmp_path, name):
    def table(path, who):
        return write_table(path, [("1", who, "p", "图左", "示例", "keep")])

    with pytest.raises(ValueError):
        agree.compare(
            table(tmp_path / "a.csv", "alice"),
            table(tmp_path / "b.csv", name),
            {"1"},
            {"p"},
        )


@pytest.mark.parametrize("ids", [("1", "1"), ("1",), ("1", "3")])
def test_rejects_wrong_batch(tmp_path, ids):
    path = write_table(tmp_path / "x.csv", [(i, "", "", "", "", "") for i in ids])
    with pytest.raises(ValueError):
        agree.read_review(path, {"1", "2"}, {"p"})


def test_export_requires_size_and_coverage_and_does_not_overwrite(tmp_path):
    path = tmp_path / "labels.jsonl"
    labels = {str(i) for i in range(24)}
    kept = {f"test:{i}": str(i % 24) for i in range(150)}
    for invalid in (dict(list(kept.items())[:-1]), dict.fromkeys(kept, "1")):
        with pytest.raises(ValueError):
            agree.export(path, invalid, labels)
        assert not path.exists()
    agree.export(path, kept, labels)
    rows = [json.loads(line) for line in path.read_bytes().splitlines()]
    assert len(rows) == 150
    assert all(set(row) == {"id", "label_id"} for row in rows)
    with pytest.raises(FileExistsError):
        agree.export(path, kept, labels)
