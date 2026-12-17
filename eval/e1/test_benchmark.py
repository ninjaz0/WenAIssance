"""本地验证评测口径，不调用远端服务。"""

import csv
import json

import cv2
import numpy as np
import pytest

import benchmark
import run


def test_perturbation_is_repeatable_and_crops():
    picture = np.full((200, 300, 3), 120, dtype=np.uint8)
    png = cv2.imencode(".png", picture)[1].tobytes()
    degraded = benchmark.degrade(png, "p1-01")
    assert degraded == benchmark.degrade(png, "p1-01")
    assert degraded != benchmark.degrade(png, "p1-02")
    img = cv2.imdecode(np.frombuffer(degraded, np.uint8), cv2.IMREAD_COLOR)
    assert img.shape[0] < 200 and img.shape[1] < 300
    assert img.std() > 0


class Dummy:
    def __init__(self):
        self.requests = []

    def chat(self, body):
        self.requests.append(body)
        reply = json.dumps({"composition": "wallpaper", "group": "p1"})
        return {"choices": [{"message": {"content": reply}}]}


def test_same_model_inputs_no_answer_and_resume(monkeypatch, tmp_path):
    monkeypatch.setattr(benchmark, "sample", lambda *args: ("image/png", b"data"))
    jobs = [("c6-04", "clean"), ("c6-04", "degraded")]
    a, b = Dummy(), Dummy()
    run.evaluate(jobs[:1], tmp_path / "a", 1, a)
    result = run.evaluate(jobs, tmp_path / "a", 1, a)
    assert result == run.evaluate(jobs, tmp_path / "b", 1, b)
    assert a.requests == b.requests and len(a.requests) == 2
    assert "c6-04" not in json.dumps(a.requests)
    assert result[jobs[0]]["group"] == "p1"
    assert all(req["model"] == "vision" for req in a.requests)


def test_confusion_counts_abstention_and_distinguishes_names(tmp_path):
    labels = [
        {"id": "p1-00", "composition": "wallpaper", "group": "p1"},
        {"id": "band-p1-00", "composition": "frieze", "group": "p1"},
        {"id": "c2-00", "composition": "rosette", "group": "C2"},
    ]
    results = {}
    for condition in benchmark.CONDITIONS:
        results["p1-00", condition] = {"composition": "wallpaper", "group": "p1"}
        results["band-p1-00", condition] = results["p1-00", condition]
        results["c2-00", condition] = {"error": 500}
    run.report(tmp_path, labels, {"测试": results})
    failures = json.loads((tmp_path / "failures.json").read_text("utf-8"))
    assert len(failures) == 4
    with (tmp_path / "0-clean-group.csv").open(encoding="utf-8") as file:
        rows = {r["真值/预测"]: r for r in csv.DictReader(file)}
    assert rows["frieze/p1"]["wallpaper/p1"] == "1"
    assert rows["rosette/C2"]["空/空"] == "1"
    assert "尚未完成" in (tmp_path / "results.md").read_text("utf-8")


@pytest.mark.parametrize("models", [["A"], ["A", "A"], ["A", " A "]])
def test_rejects_single_model_before_evaluation(monkeypatch, models):
    monkeypatch.setattr("sys.argv", ["run.py", *[f"--model={m}" for m in models]])
    monkeypatch.setattr(run, "load_settings", lambda: pytest.fail("应先检查模型数量"))
    with pytest.raises(SystemExit):
        run.main()
