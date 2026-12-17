"""E2 评测的判定和汇总。不调用解纹服务。"""

import json

import numpy as np
import pytest

from eval.e2 import score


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
    assert set(labels) == {"x:1", "x:2", "x:3"}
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
    reasons = score.formal_problems(s, [])
    assert reasons == ["1 张没有人工标注"]
    text = score.report("e2", s, reasons, runs, samples)
    assert "预演" in text and "1/1 (100.0%)" in text


def test_summary_formal_when_complete():
    samples = [{"id": "x:0"}]
    ok = {"status": "ok", "a": [50, 0], "b": [0, 60], "work": [400, 300]}
    runs = {"x:0": {"wall_ms": 500, "judge": score.judge(ok, _analysis([]))}}
    s = score.summarize(samples, {"x:0": ok}, runs)
    assert score.formal_problems(s, []) == []
    assert s["top1"] == 0 and s["top1_fail_kinds"] == {"没有晶格": 1}
    assert "正式结果" in score.report("e2", s, [], runs, samples)
