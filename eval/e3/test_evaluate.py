"""用合成响应核对 E3 评测边界。不会给馆藏图写模拟标签。"""

import csv
import hashlib
import json

import cv2
import numpy as np
import pytest

import evaluate as ev
import samples

from app.core.errors import ApiError

OPTIONS = {"x": {"name": "测试甲纹"}, "y": {"name": "测试乙纹"}}
WORK = np.full((80, 96, 3), 70, np.uint8)


class Stub:
    def __init__(self, data):
        self.data = data
        self.requests = []

    def chat(self, body):
        self.requests.append(body)
        return {"choices": [{"message": {"content": json.dumps(self.data)}}]}


def test_baseline_never_sees_names_or_retrieval_and_keeps_ranks():
    llm = Stub({"motifs": ["另一类", "测试乙纹", "测试甲纹"]})
    guesses, names = ev.vision_only(WORK, llm, OPTIONS)
    assert guesses == [None, "y", "x"] and names[0] == "另一类"
    messages = llm.requests[0]["messages"]
    assert messages[1]["content"] == [
        ev.recognition.prompt(WORK, OPTIONS, [])["messages"][1]["content"][1]
    ]
    assert "测试甲纹" not in str(messages) and "分类表" not in str(messages)


def test_full_recognition_uses_retrieved_context_without_query_metadata(monkeypatch):
    def retrieve(work, folder, version, exclude):
        assert exclude == ["test:query"]
        return [{"source": {"id": "ref:1", "title": "相似文物"}}]

    def recognize(work, llm, options, verified, similar):
        assert options == OPTIONS and similar[0]["source"]["title"] == "相似文物"
        return {"out_of_taxonomy": True, "motifs": [{"kb": "x"}]}

    monkeypatch.setattr(ev.recognition, "retrieve", retrieve)
    monkeypatch.setattr(ev.recognition, "recognize", recognize)
    result = ev.predict("full", WORK, None, OPTIONS, "test:query")
    assert result["reason"] == "表外" and result["guesses"] == []


def test_invalid_output_is_a_miss_but_outage_stops(monkeypatch):
    miss = ev.predict("vision", WORK, Stub({"motifs": "bad"}), OPTIONS, "test")
    assert miss["reason"] == "格式错误" and miss["guesses"] == []

    def fail(*args):
        raise ApiError(502, "llm_unreachable", "暂时断开")

    monkeypatch.setattr(ev, "vision_only", fail)
    with pytest.raises(ApiError):
        ev.predict("vision", WORK, None, OPTIONS, "test")


def test_equal_denominators_and_no_silent_omissions():
    truth = {"a": "x", "b": "y"}
    runs = {
        "a": {"full": {"guesses": ["x"]}, "vision": {"guesses": [None, "x"]}},
        "b": {"full": {"guesses": ["x", "y"]}, "vision": {"guesses": []}},
    }
    s = ev.summarize(truth, runs)
    assert s["full"] == {
        "total": 2,
        "top1": 1,
        "top3": 2,
        "top1_rate": 0.5,
        "top3_rate": 1.0,
        "misses": [],
    }
    assert s["vision"]["total"] == 2 and s["vision"]["top1"] == 0
    assert s["vision"]["top3"] == 1 and s["vision"]["misses"][0]["id"] == "b"
    del runs["a"]["vision"]
    with pytest.raises(ValueError):
        ev.summarize(truth, runs)
    with pytest.raises(ValueError):
        ev.summarize(truth, {"b": runs["b"]})


def test_empty_templates_stop_before_inference(tmp_path):
    rows = samples.read_lines(samples.HERE / "candidates.jsonl")
    labels = ev.recognition.taxonomy(samples.knowledge_base())
    paths = [tmp_path / "a.csv", tmp_path / "b.csv"]
    for path in paths:
        with path.open("w", encoding="utf8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(samples.REVIEW_FIELDS)
            writer.writerows([[r["id"], "", "", "", "", ""] for r in rows])
    with pytest.raises(ValueError, match="暂不运行"):
        ev.select_samples(paths, labels)


def test_two_reviewers_must_reach_both_thresholds(tmp_path, monkeypatch):
    # 临时合成编号和图片，只隔离馆藏文件校验，保留双表比较与整批计分流程。
    raw = cv2.imencode(".png", WORK)[1].tobytes()
    image = tmp_path / "synthetic.png"
    image.write_bytes(raw)
    catalog = [
        {
            "id": f"test:{i}",
            "image_file": str(image),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "suggested_label": "hidden",
        }
        for i in range(190)
    ]
    options = {str(i): {"name": f"合成类别{i}"} for i in range(24)}
    monkeypatch.setattr(ev, "VAR", tmp_path)
    monkeypatch.setattr(
        samples, "read_lines", lambda p: catalog if p.name == "candidates.jsonl" else []
    )
    monkeypatch.setattr(samples, "validate", lambda *args: None)
    monkeypatch.setattr(samples, "check_images", lambda *args: None)
    paths = [tmp_path / "first.csv", tmp_path / "second.csv"]

    def select(count, classes):
        for path in paths:
            with path.open("w", encoding="utf-8", newline="") as stream:
                writer = csv.writer(stream)
                writer.writerow(samples.REVIEW_FIELDS)
                for i, row in enumerate(catalog):
                    writer.writerow(
                        [row["id"], path.stem, i % classes, "上方", "合成测试", "keep"]
                        if i < count
                        else [row["id"], "", "", "", "", ""]
                    )
        return ev.select_samples(paths, options)

    with pytest.raises(ValueError, match="149 张"):
        select(149, 24)
    with pytest.raises(ValueError, match="23/24"):
        select(150, 23)
    rows, truth = select(150, 24)
    assert len(rows) == 150 and all(
        set(r) == {"id", "image_file", "sha256"} for r in rows
    )
    monkeypatch.setattr(ev, "predict", lambda *args: {"guesses": ["0"], "reason": None})
    scores = ev.run(rows, truth, options)["scores"]
    assert all(s["total"] == 150 and s["top1"] == 7 for s in scores.values())


def test_model_url_is_local_and_limited_to_evaluation_ports(monkeypatch):
    monkeypatch.setenv("LLM_BASE_URL", "https://example.invalid/v1")
    monkeypatch.delenv("E3_LOCAL_PORT", raising=False)
    assert ev.model_url() == "http://127.0.0.1:19381/v1"
    monkeypatch.setenv("E3_LOCAL_PORT", "19383")
    assert ev.model_url() == "http://127.0.0.1:19383/v1"
    for port in ("8000", "19381@example.invalid", "19383/v1"):
        monkeypatch.setenv("E3_LOCAL_PORT", port)
        with pytest.raises(ValueError, match="E3_LOCAL_PORT"):
            ev.model_url()


def test_resume_only_missing_method_and_never_score_smoke(tmp_path, monkeypatch):
    monkeypatch.delenv("E3_LOCAL_PORT", raising=False)
    monkeypatch.setattr(ev, "VAR", tmp_path)
    path = tmp_path / "example.png"
    path.write_bytes(cv2.imencode(".png", WORK)[1].tobytes())
    rows = [{"id": "test:1", "image_file": str(path)}]
    calls = []

    def predict(method, work, llm, options, key):
        assert llm.settings.llm_base_url == "http://127.0.0.1:19381/v1"
        calls.append(method)
        if len(calls) == 2:
            raise ApiError(502, "llm_unreachable", "暂时断开")
        return {"reason": None, "guesses": ["x"], "ms": 2}

    monkeypatch.setattr(ev, "predict", predict)
    with pytest.raises(ApiError):
        ev.run(rows, None, OPTIONS)
    report = ev.run(rows, None, OPTIONS)
    assert calls == ["full", "vision", "vision"]
    assert "scores" not in report and "truth" not in report
    ev.run(rows, None, OPTIONS)
    assert len(calls) == 3
