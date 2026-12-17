"""检查选图记录的顺序、连续性和最终入选清单，不依赖本机原图。"""

import json

import pytest

from eval.e2 import testset


@pytest.mark.parametrize("name", ["testset", "f2"])
def test_screening_order_and_selection(name):
    rows = testset.read_jsonl(testset.CURATED.with_name(f"{name}-screening.jsonl"))
    assert [r["rank"] for r in rows] == list(range(len(rows)))
    ids = [r["id"] for r in rows]

    def order(rid):
        return testset.sha256(rid.encode())

    assert ids == sorted(set(ids), key=order)
    chosen = [r["id"] for r in rows if r["decision"] == "accept"]
    if name == "f2":
        all_images = json.loads(testset.CURATED.read_bytes())["images"]
        previous = {r["id"] for r in all_images[:10]}
        pool = {r["id"] for r in testset.read_jsonl(testset.REFS)} - previous
        assert ids == sorted(pool, key=order)[: len(ids)]
        assert chosen == [r["id"] for r in all_images[10:]]
        assert len(chosen) == 10 and "met:69760" in chosen
        assert [r["id"] for r in rows if r["decision"] == "spare"] == ["met:50492"]
    else:
        assert chosen == [r["id"] for r in testset.read_jsonl(testset.TESTSET)]
        assert len(chosen) == 50
        assert ids.count("aic:135324") == 1
