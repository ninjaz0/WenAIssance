"""用合成图片和临时目录验证演示迁移，不读写真实用户缓存或启动模型。"""

import json
import os
from zipfile import ZipFile

import cv2
import numpy as np
import pytest

import bundle
import curated
import playback
from app.core.cache import ResultCache
from app.core.settings import Settings
from app.core.storage import Storage
from app.main import create_app
from app.vision import embed
from fastapi.testclient import TestClient


@pytest.fixture
def packed(tmp_path, monkeypatch):
    var = tmp_path / "var"
    monkeypatch.setattr(curated, "ROOT", tmp_path)
    monkeypatch.setattr(bundle, "VAR", var)
    monkeypatch.setattr(bundle, "DEMO", var / "demo")
    records = {}
    storage = Storage(var / "files")
    photo = np.tile(
        np.random.default_rng(42).integers(0, 256, (40, 48), dtype=np.uint8), (5, 5)
    )
    raw = cv2.imencode(".jpg", photo)[1].tobytes()
    for n in range(1, 7):
        key = f"met:{n}"
        records[key] = {
            "id": key,
            "url": f"https://example.org/{n}",
            "license": "CC0",
            "title": "测试图",
            "image_url": f"https://example.org/{n}.jpg",
            "image_file": f"var/refs/images/met-{n}-web-large.jpg",
        }
        storage.save(f"refs/met-{n}.jpg", raw)
        original = tmp_path / records[key]["image_file"]
        original.parent.mkdir(parents=True, exist_ok=True)
        original.write_bytes(raw)
    manifest = tmp_path / "sources.jsonl"
    manifest.write_bytes(b"".join(bundle.encode(r) + b"\n" for r in records.values()))
    monkeypatch.setattr(embed, "MANIFEST", manifest)
    roi = {"type": "rect", "points": [[0, 0], [240, 0], [240, 200], [0, 200]]}
    catalog = curated.prepare([{"id": "met:1", "roi": roi}], records, storage)
    monkeypatch.setattr(playback, "inputs", lambda: (records, catalog))
    embed.Index(list(records), np.ones((6, embed.DIM), np.float32)).save(var / "refs")
    os.utime(var / "refs/vectors.npz", (1_700_000_000, 1_700_000_000))
    rec = {
        "version": "0.1",
        "id": "rc_test",
        "motifs": [],
        "out_of_taxonomy": True,
        "composition": "wallpaper",
        "rationale": "按行重复。",
        "kb_cards": [],
        "model": {"name": "qwen3-vl-2b", "at": "2026-12-19T00:00:00Z"},
        "warnings": [],
        "period_distribution": [],
        "similar": [
            {
                "source": {
                    k: records[f"met:{n}"][k] for k in ("id", "url", "license", "title")
                },
                "image": f"/files/refs/met-{n}.jpg",
                "score": 0.6,
            }
            for n in range(2, 7)
        ],
    }
    key = playback.offline_key(var, catalog[0], raw)
    cache = ResultCache(var, "recognize", storage)
    cache.put(key, rec)
    cache.put("private", {"private": "hidden"})
    storage.save("uploads/private.jpg", b"hidden")
    storage.save("refs/unused.jpg", b"hidden")
    (var / ".env").write_text("unused", encoding="utf-8")
    return bundle.pack(), key


def test_isolated_round_trip(packed):
    path, key = packed
    with ZipFile(path) as archive:
        assert len(archive.namelist()) == 10
        assert not any(
            "private" in n or "unused" in n or ".env" in n or n.startswith("models/")
            for n in archive.namelist()
        )
        assert b"hidden" not in archive.read("snapshots.json")
    dest = bundle.install(path, "isolated", bundle.digest(path))
    with TestClient(create_app(Settings(var_dir=dest))) as client:
        playback.check_demo(client, dest, False)
        row = client.get("/files/curated/index.json").json()[0]
        raw = client.get(row["image"]).content
        assert playback.offline_key(dest, row, raw) != key
        # 改框后不得复用旧识纹。
        row["roi"]["points"][1][0] = 230
        row["roi"]["points"][2][0] = 230
        changed = client.post(
            "/api/recognize",
            files={"file": ("x.jpg", raw, "image/jpeg")},
            data={"roi": json.dumps(row["roi"]), "source": json.dumps(row["source"])},
        )
        assert changed.status_code == 503
    with pytest.raises(ValueError, match="已存在"):
        bundle.install(path, "isolated")
    assert (dest / "files/curated/index.json").is_file()


def test_old_bundle_only_migrates_across_reviewed_versions(packed, monkeypatch):
    path, _ = packed
    old = path.with_name("legacy.zip")
    with ZipFile(path) as src, ZipFile(old, "w") as out:
        for name in src.namelist():
            data = src.read(name)
            if name == "manifest.json":
                meta = json.loads(data)
                meta["inputs"] = bundle.compatibility(
                    bundle.VAR, playback.inputs()[1], engine="3c7d9e2a4671a261"
                )
                data = bundle.encode(meta)
            out.writestr(name, data)
    monkeypatch.setattr(bundle, "engine_fingerprint", lambda _: "960e65e190458def")
    dest = bundle.install(old, "migrated")
    # 即便主服务配置了远端，也应先读入本地精选图，且完全不占额度。
    settings = Settings(
        var_dir=dest, recognize_upstream="https://example.invalid", daily_budget=0
    )
    with TestClient(create_app(settings)) as client:
        playback.replay(client)
    monkeypatch.setattr(bundle, "engine_fingerprint", lambda _: "future")
    with pytest.raises(ValueError, match="不一致"):
        bundle.install(old, "future")


@pytest.mark.parametrize("bad", ["extra", "corrupt", "version", "snapshot", "checksum"])
def test_reject_before_publish(packed, bad):
    path, _ = packed
    modified = path.with_name("bad.zip")
    with ZipFile(path) as src, ZipFile(modified, "w") as out:
        for name in src.namelist():
            data = src.read(name)
            if name == "files/curated/1.jpg" and bad == "corrupt":
                data = b"wrong photo"
            if name == "manifest.json" and bad == "version":
                data = bundle.encode({**json.loads(data), "inputs": "other"})
            if name == "snapshots.json" and bad == "snapshot":
                rec = json.loads(data)
                rec["met:1"]["similar"][0]["image"] = "/files/uploads/private.jpg"
                data = bundle.encode(rec)
            out.writestr(name, data)
        if bad == "extra":
            out.writestr("../escape.txt", b"untrusted")
    with pytest.raises(ValueError):
        bundle.install(modified, "isolated", "0" * 64 if bad == "checksum" else None)
    assert not (bundle.DEMO / "isolated").exists()
    assert not (bundle.DEMO / "escape.txt").exists()


@pytest.mark.parametrize("name", ["..", "../../var", "bad/name", "a:b", "", "a" * 49])
def test_reject_invalid_destination(name, tmp_path):
    with pytest.raises(ValueError, match="目录名"):
        bundle.install(tmp_path / "absent.zip", name)
