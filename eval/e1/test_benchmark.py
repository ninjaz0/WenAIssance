"""本地验证评测口径，不调用远端服务。"""

import csv
import json

import cv2
import numpy as np
import pytest

import benchmark
import dev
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


def test_local_ports_do_not_inherit_remote_credentials(tmp_path, monkeypatch):
    from app.core.settings import Settings
    from app.core.errors import ApiError
    from app.core.llm import LlmClient

    monkeypatch.delenv("E1_LOCAL_KEY", raising=False)
    settings = Settings(
        llm_api_key="test-only",
        llm_base_url="https://example.invalid",
        var_dir=tmp_path,
    )
    a = run.LocalVision(settings, "a", 19381)
    b = run.LocalVision(settings, "b", 19382)
    assert a.settings.llm_api_key is None
    assert a.settings.llm_base_url == "http://127.0.0.1:19381/v1"
    requests = []

    def fake(self, body):
        requests.append(body)
        return {"model": "a"}

    monkeypatch.setattr(LlmClient, "chat", fake)
    a.chat({"messages": []})
    with pytest.raises(ApiError, match="模型名"):
        b.chat({"messages": []})
    assert requests[0] == requests[1]
    choices = requests[0]["response_format"]["json_schema"]["schema"]["oneOf"]
    for choice in choices[:-1]:
        p = choice["properties"]
        assert p["group"]["enum"] == [
            *benchmark.OPTIONS[p["composition"]["const"]],
            None,
        ]


def test_loopback_evaluation_does_not_consume_the_service_budget(tmp_path):
    import httpx

    from app.core.errors import ApiError
    from app.core.llm import LlmClient
    from app.core.settings import Settings

    settings = Settings(
        var_dir=tmp_path,
        llm_base_url="https://example.invalid",
        llm_vision_model="team",
        daily_budget=1,
    )
    transport = httpx.MockTransport(
        lambda req: httpx.Response(
            200, json={"model": json.loads(req.content)["model"]}
        )
    )
    service = LlmClient(settings, transport=transport)
    local = run.LocalVision(settings, "local", 19381)
    local.transport = transport
    body = {"model": "vision", "messages": []}
    assert local.chat(body)["model"] == "local"
    assert service.budget.used() == 0
    assert not service.log_path.exists()
    assert local.log_path.is_file()
    assert service.chat(body)["model"] == "team"
    with pytest.raises(ApiError) as exc:
        service.chat(body)
    assert exc.value.code == "budget_exhausted"
    assert local.chat(body)["model"] == "local"
    assert service.budget.used() == 1


def test_dev_filter_never_overwrites_the_full_run(tmp_path, monkeypatch):
    monkeypatch.setattr(dev, "ROOT", tmp_path)
    folder = tmp_path / "var/eval/e1/dev"
    folder.mkdir(parents=True)
    labels = []
    for key in ("p1-00", "p2-00"):
        labels.append(
            {"id": key, "composition": "wallpaper", "group": key[:2], "order": 1}
        )
        (folder / f"{key}.png").write_bytes(b"data")
    (folder / "labels.json").write_text(json.dumps(labels), encoding="utf-8")

    class Client:
        def post(self, *args, **kwargs):
            import httpx

            return httpx.Response(
                200,
                json={
                    "composition": "wallpaper",
                    "symmetry": None,
                    "lattices": [],
                    "timing_ms": 1,
                },
            )

    monkeypatch.setattr(dev, "TestClient", lambda *args, **kwargs: Client())
    assert dev.main([]) == 0
    full = folder / "results.json"
    original = full.read_bytes()
    assert len(json.loads(original)) == 2
    assert dev.main(["--only", "p2"]) == 0
    filtered = folder / "results-filtered.json"
    subset = filtered.read_bytes()
    assert [r["id"] for r in json.loads(subset)] == ["p2-00"]
    for prefix in ("nonexistent", "", " "):
        with pytest.raises(SystemExit) as exc:
            dev.main(["--only", prefix])
        assert exc.value.code == 2
    assert full.read_bytes() == original and filtered.read_bytes() == subset


def test_concurrent_jobs_keep_sample_ids(tmp_path, monkeypatch):
    import time

    jobs = [(str(i), "clean") for i in range(5)]

    def fake(client, job):
        if job[0] == "0":
            time.sleep(0.04)
        return {"group": job[0]}

    monkeypatch.setattr(run, "predict", fake)
    results = run.evaluate(jobs, tmp_path / "jobs", 3, Dummy())
    assert all(results[job]["group"] == job[0] for job in jobs)


def test_local_preset_offline_replay_preserves_full_report(monkeypatch, tmp_path):
    monkeypatch.setattr(run, "BASE", tmp_path)
    labels = [
        {"id": f"{k}-1", "composition": k, "group": v[0]}
        for k, v in benchmark.OPTIONS.items()
    ]
    monkeypatch.setattr(run, "dataset", lambda: (labels, "id"))
    monkeypatch.setattr(run, "predict", lambda client, job: {})
    monkeypatch.setattr(run, "engine_fingerprint", lambda: "engine")
    jobs = [(r["id"], c) for r in labels for c in benchmark.CONDITIONS]
    run.evaluate(jobs, tmp_path / "predictions/id/engine", 1, Dummy())
    models = []

    def fake(client, job):
        models.append((client.settings.llm_vision_model, client.settings.llm_base_url))
        return {"composition": "wallpaper", "group": "p1"}

    monkeypatch.setattr(run, "predict", fake)
    monkeypatch.setattr("sys.argv", ["run.py", "--local"])
    run.main()
    assert (
        models
        == [("qwen35-08b", "http://127.0.0.1:19382/v1")] * 6
        + [("qwen3-vl-2b", "http://127.0.0.1:19381/v1")] * 6
    )
    full = tmp_path / "full/results.md"
    results = full.read_bytes()
    models.clear()
    run.main()
    assert not models
    monkeypatch.setattr("sys.argv", ["run.py"])
    run.main()
    assert full.read_bytes() == results
    assert (tmp_path / "full/algorithm/results.md").exists()
