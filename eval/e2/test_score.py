"""E2 评测的判定和汇总。不调用解纹服务。"""

import json

import numpy as np
import pytest

from eval.e2 import score


@pytest.mark.parametrize("name", ["Bai", "Cai", "Kai", "Xiaohai"])
def test_pinyin_name_can_end_in_ai(tmp_path, name):
    path = tmp_path / "person.jsonl"
    path.write_text(json.dumps({"id": "x", "status": "none", "annotator": name}))
    assert score.load_labels([path])[1] == []


@pytest.mark.parametrize("name", ["AI", "AI 标注", "由AI生成", "OpenAI", "Claude"])
def test_machine_attribution_still_blocks_formal_scoring(tmp_path, name):
    path = tmp_path / "machine.jsonl"
    path.write_text(json.dumps({"id": "x", "status": "none", "annotator": name}))
    assert any("不算人工真值" in p for p in score.load_labels([path])[1])


def test_same_lattice_with_other_basis_is_correct():
    # 同一晶格换一组基（加减、取反、交换）仍算对
    r = score.compare([100, 0], [30, 80], [-130, -80], [100, 0])
    assert r["ok"] and r["kind"] == "对"
    assert r["area_ratio"] == pytest.approx(1)


def test_error_within_five_percent():
    ok = score.compare([100, 0], [0, 120], [104, 0], [0, 115])
    bad = score.compare([100, 0], [0, 120], [106, 0], [0, 120])
    assert ok["ok"]
    assert not bad["ok"] and bad["kind"] == "其他"
    assert bad["errors"][0] == pytest.approx(0.06)


def test_half_and_double_period():
    half = score.compare([100, 0], [0, 120], [50, 0], [0, 120])
    double = score.compare([100, 0], [0, 120], [200, 0], [0, 120])
    assert not half["ok"] and half["kind"] == "半周期"
    assert half["area_ratio"] == pytest.approx(0.5)
    assert not double["ok"] and double["kind"] == "倍周期"


def test_centered_cell_is_not_the_primitive_cell():
    # 有心矩形：原胞 (50, 60)、(50, -60)，常规胞 100×120 面积是 2 倍
    r = score.compare([50, 60], [50, -60], [100, 0], [0, 120])
    assert not r["ok"] and r["kind"] == "倍周期"


def test_hex_lattice_any_shortest_basis():
    a = np.array([100.0, 0.0])
    b = np.array([50.0, 50.0 * 3**0.5])
    assert score.compare(a, b, b, b - a)["ok"]


def test_collinear_candidate():
    r = score.compare([100, 0], [0, 100], [100, 0], [200, 0])
    assert not r["ok"] and r["kind"] == "其他"


def test_collinear_label_is_rejected(tmp_path):
    path = tmp_path / "l.jsonl"
    rows = [
        {"id": "x:1", "status": "ok", "a": [1, 0], "b": [2, 0], "annotator": "A"},
        {"id": "x:2", "status": "ok", "a": [1, 0], "b": [0, 1], "annotator": "Claude"},
        {"id": "x:3", "status": "maybe", "annotator": "B"},
    ]
    path.write_text("\n".join(json.dumps(r) for r in rows), "utf-8")
    labels, problems = score.load_labels([path])
    assert "x:1" not in labels
    assert any("共线" in p for p in problems)
    assert any("AI" in p for p in problems)
    assert any("状态" in p for p in problems)


def _analysis(lattices, work=(400, 300)):
    return {
        "image": {"width": work[0], "height": work[1]},
        "lattices": [{"a": a, "b": b} for a, b in lattices],
    }


def test_judge_scales_labels_and_ranks():
    label = {"status": "ok", "a": [50, 0], "b": [0, 60], "work": [200, 150]}
    an = _analysis([([50, 0], [0, 120]), ([100, 0], [0, 120])])
    j = score.judge(label, an)
    assert not j["top1"] and j["top3"] and j["rank"] == 2
    assert j["kind"] == "半周期" and j["work_mismatch"]


def test_judge_without_lattice():
    label = {"status": "ok", "a": [50, 0], "b": [0, 60], "work": [400, 300]}
    j = score.judge(label, _analysis([]))
    assert not j["top1"] and not j["top3"] and j["kind"] == "没有晶格"


def test_summary_is_rehearsal_without_full_labels():
    samples = [{"id": f"x:{i}"} for i in range(3)]
    ok = {"status": "ok", "a": [50, 0], "b": [0, 60], "work": [400, 300]}
    labels = {"x:0": ok, "x:1": {"status": "none"}}
    runs = {
        "x:0": {
            "wall_ms": 900,
            "judge": score.judge(ok, _analysis([([50, 0], [0, 60])])),
        },
        "x:1": {"wall_ms": 9100},
        "x:2": {"wall_ms": 700},
    }
    s = score.summarize(samples, labels, runs)
    assert s["scored"] == 1 and s["top1"] == 1 and s["top3"] == 1
    assert s["no_lattice"] == ["x:1"] and s["missing"] == ["x:2"]
    assert s["time_ms"]["over_limit"] == 1 and s["time_ms"]["max"] == 9100
    reasons = score.formal_problems(s, [], "e2")
    assert "1 张没有人工标注" in reasons
    assert any("没有二维晶格" in r for r in reasons)
    text = score.report("e2", s, reasons, runs, samples)
    assert "预演" in text and "1/50" in text and "100.0%" not in text


def batch(n=20, hits=16, misses=0, ms=8000):
    samples = [{"id": f"x:{i}"} for i in range(n)]
    ok = {"status": "ok", "a": [50, 0], "b": [0, 60], "work": [400, 300]}
    labels, runs = {}, {}
    for i, sample in enumerate(samples):
        sid = sample["id"]
        labels[sid] = ok.copy()
        vectors = [([50, 0], [0, 60])]
        if i >= hits:
            vectors.insert(0, ([25, 0], [0, 60]))
        an = _analysis([] if i >= n - misses else vectors)
        runs[sid] = {
            "wall_ms": ms,
            "lattices": an["lattices"],
            "judge": score.judge(ok, an),
        }
    return samples, labels, runs


@pytest.mark.parametrize("excluded", [7, 20])
def test_none_cannot_shrink_denominator(excluded):
    samples, labels, runs = batch(hits=20)
    for i in range(excluded):
        labels[f"x:{i}"] = {"status": "none"}
        runs[f"x:{i}"].pop("judge")
    s = score.summarize(samples, labels, runs)
    reasons = score.formal_problems(s, [], "f2")
    assert reasons and s["scored"] == 20 - excluded
    text = score.report("f2", s, reasons, runs, samples)
    assert "预演，暂不判定" in text and "100.0%" not in text
    assert f"{20 - excluded}/20" in text
    if excluded == 20:
        assert "没有可计分的标注" in text


@pytest.mark.parametrize(("name", "count"), [("e2", 49), ("f2", 19), ("f2", 0)])
def test_incomplete_sample_set(name, count):
    s = score.summarize(*batch(n=count))
    assert score.formal_problems(s, [], name)


@pytest.mark.parametrize(
    ("hits", "misses", "ms", "passed"),
    [
        (16, 0, 8000, True),
        (15, 0, 500, False),
        (19, 1, 500, False),
        (20, 0, 8001, False),
    ],
)
def test_f2_acceptance(hits, misses, ms, passed):
    samples, labels, runs = batch(hits=hits, misses=misses, ms=ms)
    summary = score.summarize(samples, labels, runs)
    assert not score.formal_problems(summary, [], "f2")
    assert all(score.f2_acceptance(summary).values()) is passed
    assert len(summary["no_candidates"]) == misses
    text = score.report("f2", summary, [], runs, samples)
    assert ("验收（达标）" if passed else "验收（不达标）") in text


def test_e2_missed_candidates_are_errors_when_labeled():
    samples, labels, runs = batch(n=50, hits=32, misses=18)
    s = score.summarize(samples, labels, runs)
    assert score.formal_problems(s, [], "e2") == []
    assert s["top1_fail_kinds"] == {"没有晶格": 18}
    assert "32/50 (64.0%)" in score.report("e2", s, [], runs, samples)


def test_duplicate_labels_do_not_overwrite(tmp_path):
    path = tmp_path / "two.jsonl"
    path.write_text(
        "\n".join(
            json.dumps({"id": "x", "status": "none", "annotator": who})
            for who in ["A", "B"]
        ),
        "utf-8",
    )
    labels, problems = score.load_labels([path])
    assert labels["x"]["annotator"] == "A"
    assert any("重复标注" in p for p in problems)


@pytest.mark.parametrize(
    "field, value", [("work", [0, 100]), ("a", [1]), ("b", [0, float("nan")])]
)
def test_invalid_label_cannot_reach_judge(tmp_path, field, value):
    row = {
        "id": "x",
        "status": "ok",
        "annotator": "A",
        "a": [10, 0],
        "b": [0, 10],
        "work": [100, 100],
    }
    row[field] = value
    path = tmp_path / "invalid.jsonl"
    path.write_text(json.dumps(row), "utf-8")
    labels, problems = score.load_labels([path])
    assert problems and not labels
