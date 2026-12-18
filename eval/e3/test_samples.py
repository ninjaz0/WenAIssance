"""E3 清单测试离线运行，不要求已下载整批原图。"""

import csv
import hashlib
import json

import cv2
import numpy as np
import pytest

import samples


@pytest.fixture
def catalog():
    return samples.read_lines(samples.HERE / "candidates.jsonl")


def test_independent_candidates_cover_taxonomy(catalog):
    refs = samples.read_lines(samples.ROOT / "data/refs/manifest.jsonl")
    dev = json.loads((samples.ROOT / "eval/e2/curated.json").read_bytes())["images"]
    labels = samples.taxonomy(samples.knowledge_base())
    counts = samples.validate(catalog, refs, {r["id"] for r in dev}, labels)
    assert set(counts) == set(labels)
    assert not any("label" in r for r in catalog)


def test_priority_review_is_reproducible_and_blind(tmp_path, catalog):
    order = samples.priority_order(catalog)
    assert order == samples.priority_order(reversed(catalog))
    assert len({r["id"] for r in order}) == len(catalog)
    assert len({r["suggested_label"] for r in order[:150]}) == 24
    original = samples.review_files(catalog, {}, tmp_path)
    old = original.read_bytes()
    path = samples.review_files(catalog, {}, tmp_path, priority=True)
    assert path != original and original.read_bytes() == old
    page = path.read_text(encoding="utf-8")
    assert 'data-first="150"' in page and "suggested_label" not in page
    assert page.index(f'data-id="{order[0]["id"]}"') < page.index(
        f'data-id="{order[150]["id"]}"'
    )
    for i in (1, 2):
        with (tmp_path / f"review-{i}.csv").open(encoding="utf-8") as stream:
            assert all(
                not r["label_id"] and not r["decision"] for r in csv.DictReader(stream)
            )


def test_rejects_overlap(catalog):
    row = catalog[0]
    for refs, ids in [
        ([row], set()),
        ([], {row["id"]}),
        ([dict(row, id="met:0")], set()),
    ]:
        with pytest.raises(ValueError, match="重复"):
            samples.validate(catalog, refs, ids, {})
    for key in ("id", "image_url", "sha256"):
        with pytest.raises(ValueError, match="重复"):
            samples.validate(
                [row, {**catalog[1], key: row[key]}], [], [], {row["suggested_label"]}
            )


@pytest.mark.parametrize(
    "change",
    [
        {"license": "unknown"},
        {"image_url": "https://example.org/x.jpg"},
        {"image_file": "../other.jpg"},
        {"metadata_url": "https://example.org/"},
        {"status": "verified"},
        {"basis": "visual", "note": ""},
    ],
)
def test_rejects_untrusted_records(catalog, change):
    row = {**catalog[0], **change}
    with pytest.raises(ValueError, match=row["id"]):
        samples.validate([row], [], [], {row["suggested_label"]})


def test_download_checks_bytes_before_saving(tmp_path, monkeypatch, catalog):
    monkeypatch.setattr(samples, "ROOT", tmp_path)
    raw = cv2.imencode(".jpg", np.zeros((16, 32, 3), dtype=np.uint8))[1].tobytes()
    row = dict(catalog[0], sha256=hashlib.sha256(raw).hexdigest(), height=16, width=32)
    path = tmp_path / row["image_file"]
    monkeypatch.setattr(samples, "fetch", lambda *_: b"wrong")
    with pytest.raises(ValueError, match="摘要"):
        samples.check_images([row], [], True)
    assert not path.exists()
    monkeypatch.setattr(samples, "fetch", lambda *_: raw)
    samples.check_images([row], [], True)
    assert path.read_bytes() == raw
    with pytest.raises(ValueError, match="字节相同"):
        samples.check_images([row], [dict(row, id="met:1")], False)
    with pytest.raises(ValueError, match="尺寸"):
        samples.verify(dict(row, width=48), raw)


def test_review_files_keep_independent_notes(tmp_path, catalog):
    rows = [
        dict(
            catalog[0],
            title="<title>",
            suggested_label="hidden-label",
            note="hidden-note",
        )
    ]
    samples.review_files(rows, {}, tmp_path)
    page = (tmp_path / "review.html").read_text("utf-8")
    assert "&lt;title&gt;" in page and "hidden-" not in page
    for index in (1, 2):
        path = tmp_path / f"review-{index}.csv"
        with path.open(encoding="utf-8") as handle:
            (record,) = csv.DictReader(handle)
        assert record["id"] == rows[0]["id"]
        assert not record["label_id"] and not record["decision"]
    path.write_text(path.read_text("utf-8").replace(",,,,,", ",A,,,,keep"), "utf-8")
    samples.review_files(rows, {}, tmp_path)
    assert "keep" in path.read_text("utf-8")
    with pytest.raises(ValueError, match="另存"):
        samples.review_files(catalog, {}, tmp_path)
