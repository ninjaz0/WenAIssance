"""读取契约收口前保存的设计快照：不合规的解纹、识纹快照置为 None，其余保留。"""

import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app.routers import designs

ROOT = Path(__file__).resolve().parents[3]
DEMO = json.loads((ROOT / "contracts/fixtures/design/demo.json").read_text("utf-8"))
ANALYSIS = json.loads(
    (ROOT / "contracts/fixtures/analysis/met-69767.json").read_text("utf-8")
)


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(designs, "DATABASE", tmp_path / "designs.sqlite3")

    def put(record: dict) -> str:
        with closing(designs.connect()) as db, db:
            db.execute(
                "INSERT INTO snapshots VALUES (?,?)",
                (record["id"], json.dumps(record, ensure_ascii=False)),
            )
        return record["id"]

    return put


def body(resp) -> dict:
    return json.loads(resp.body)


def test_placeholder_snapshots_become_null(store):
    legacy = {
        **DEMO,
        "id": "ds_legacy",
        "source": {"image": None, "analysis": {"id": "an_1"}, "refs": []},
        "recognition": {"motifs": [], "out_of_taxonomy": True},
    }
    resp = designs.get_design(store(legacy))
    assert resp.status_code == 200
    got = body(resp)
    assert got["source"]["analysis"] is None
    assert got["recognition"] is None
    assert got["wenpus"] == DEMO["wenpus"]
    # 库里的原始记录不改写
    with closing(sqlite3.connect(designs.DATABASE)) as db:
        raw = db.execute("SELECT content FROM snapshots").fetchone()[0]
    assert json.loads(raw)["recognition"] == {"motifs": [], "out_of_taxonomy": True}


def test_valid_snapshot_kept_and_other_errors_still_rejected(store):
    mixed = {
        **DEMO,
        "id": "ds_mixed",
        "source": {"image": None, "analysis": ANALYSIS, "refs": []},
        "recognition": {"motifs": []},
    }
    got = body(designs.get_design(store(mixed)))
    assert got["source"]["analysis"] == ANALYSIS
    assert got["recognition"] is None

    broken = {**DEMO, "id": "ds_broken", "name": 1, "recognition": {"motifs": []}}
    assert designs.get_design(store(broken)).status_code == 409


def test_upgrade_is_read_only_helper():
    assert designs.upgrade_legacy(DEMO) is DEMO
    assert designs.upgrade_legacy([]) == []
