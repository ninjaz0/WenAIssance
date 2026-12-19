"""标注收件预检。只用临时合成记录，不运行模型。"""

import csv
import json

import pytest

import evaluate
import inbox
import samples


def test_missing_duplicate_and_misplaced_files(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(inbox, "ROOT", tmp_path)
    (tmp_path / "e2-a.jsonl").write_text(
        json.dumps({"id": "test:1", "set": "e2", "status": "ok"}), "utf-8"
    )
    (tmp_path / "f2-a.jsonl").write_text('{"set":"e2","id":"x"}', "utf-8")
    (tmp_path / "e3-a-backup.json").write_text("{}", "utf-8")
    args = ["--folder", str(tmp_path)]
    assert inbox.main(args) == 1
    output = capsys.readouterr().out
    assert "已导出 1 张" in output and "#45" in output
    assert "任务或编号不符" in output and "0/2 份" in output
    (tmp_path / "e2-a (1).jsonl").write_text("", "utf-8")
    assert inbox.main([*args, "--run", "e2"]) == 1
    assert "2/1 份" in capsys.readouterr().out


def test_supplement_requires_two_independent_reviews_and_opt_in(
    tmp_path, monkeypatch, capsys
):
    options = {str(i): {"name": f"合成类别{i}"} for i in range(24)}
    catalog = [
        {"id": f"test:{i}", "image_file": "synthetic", "sha256": str(i)}
        for i in range(153)
    ]
    parts = {"candidates.jsonl": catalog[:149], "supplement.jsonl": catalog[149:]}
    monkeypatch.setattr(samples, "read_lines", lambda p: parts.get(p.name, []))
    monkeypatch.setattr(samples, "taxonomy", lambda *_: options)
    monkeypatch.setattr(samples, "validate", lambda *args: None)
    monkeypatch.setattr(samples, "check_images", lambda *args: None)
    calls = []
    monkeypatch.setattr(evaluate, "run", lambda *args: calls.append(args))

    def save(name, reviewer, rows):
        with (tmp_path / name).open("w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(samples.REVIEW_FIELDS)
            for i, row in enumerate(rows):
                writer.writerow([row["id"], reviewer, i % 24, "中", "合成", "keep"])

    args = ["--folder", str(tmp_path)]
    save("e3-a.csv", "甲", catalog[:149])
    assert inbox.main([*args, "--run", "e3"]) == 1
    assert "149/149" in capsys.readouterr().out
    save("e3-b.csv", "乙", catalog[:149])
    save("supplement-e3-a.csv", "甲", catalog[149:])
    save("supplement-e3-b.csv", "甲", catalog[149:])
    assert inbox.main([*args, "--run", "e3"]) == 1
    assert "一致保留 149 张" in capsys.readouterr().out
    assert inbox.main([*args, "--run", "e3", "--supplement"]) == 1
    assert "署名相同" in capsys.readouterr().out
    save("supplement-e3-b.csv", "乙", catalog[149:])
    inputs = {p: p.read_bytes() for p in tmp_path.iterdir()}
    assert inbox.main([*args, "--supplement"]) == 1  # E2 和 F2 仍缺
    assert "--run e3 --supplement" in capsys.readouterr().out
    assert not calls
    assert inbox.main([*args, "--run", "e3", "--supplement"]) == 0
    assert len(calls) == 1 and len(calls[0][1]) == 153
    assert {p: p.read_bytes() for p in tmp_path.iterdir()} == inputs
    with pytest.raises(ValueError, match="原批"):
        evaluate.select_samples(None, options, ["a", "b"])
