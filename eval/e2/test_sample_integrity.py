"""同一份清单同时约束工作图生成与计分，不能只比对图片尺寸。"""

import cv2
import numpy as np
import pytest

from eval.e2 import label, score, testset


def image(gray):
    pixels = np.full((300, 400, 3), gray, np.uint8)
    return cv2.imencode(".png", pixels)[1].tobytes()


@pytest.mark.parametrize("digest_present", [True, False])
def test_unverified_image_excluded_from_labels_and_scores(
    tmp_path, monkeypatch, digest_present
):
    sample = dict(id="x:1", title="样例", url="https://example.org", image_file="x.png")
    if digest_present:
        sample["sha256"] = testset.sha256(image(255))
    manifest = tmp_path / "testset.jsonl"
    testset.write_jsonl(manifest, [sample])
    monkeypatch.setattr(testset, "ROOT", tmp_path)
    monkeypatch.setattr(testset, "TESTSET", manifest)
    path = tmp_path / "x.png"
    path.write_bytes(image(255))
    if digest_present:
        assert testset.read_sample(testset.load_samples("e2")[0]) == path.read_bytes()
        assert not label.build("e2", tmp_path, [])[1]
    path.write_bytes(image(128))
    page, problems = label.build("e2", tmp_path, [])
    assert problems and "SHA-256" in problems[0]
    assert "work/x-1.png" not in page.read_text("utf-8")

    samples = testset.load_samples("e2")
    labels = {"x:1": dict(status="ok", work=[400, 300], a=[50, 0], b=[0, 60])}
    runs = score.run_all(samples, tmp_path, labels)
    assert "SHA-256" in runs["x:1"]["error"]
    for i in range(2, 51):
        rid = f"x:{i}"
        samples.append({"id": rid})
        labels[rid] = labels["x:1"]
        runs[rid] = {
            "judge": score.judge(
                labels[rid],
                {
                    "image": {"width": 400, "height": 300},
                    "lattices": [],
                },
            )
        }
    summary = score.summarize(samples, labels, runs)
    assert summary["run_errors"] == ["x:1"] and summary["scored"] == 49
    assert score.formal_problems(summary, [], "e2")


def test_f2_catalog_without_digest_still_loads(tmp_path):
    sample = testset.load_samples("f2")[0]
    sample["path"] = tmp_path / "f2.png"
    sample["path"].write_bytes(image(128))
    assert testset.read_sample(sample) == image(128)
