"""参考图向量库：预处理、检索、增量构建和存取。不需要 torch，编码器用假的代替。"""

import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from app.vision import embed


def fake_encode(images):
    """按平均颜色给一个确定的向量：颜色相近的图向量相近。"""
    out = []
    for img in images:
        m = img.reshape(-1, 3).mean(axis=0)
        v = np.zeros(embed.DIM, np.float32)
        v[:3] = m
        v[3] = 1.0
        out.append(v)
    return embed.normalize(np.stack(out))


def test_preprocess_shape_and_crop():
    img = np.zeros((300, 900, 3), np.uint8)
    img[:, 400:500] = 255  # 中间一条白
    x = embed.preprocess(img)
    assert x.shape == (3, embed.SIZE, embed.SIZE)
    assert x.dtype == np.float32
    # 居中裁剪：白条在中间
    assert x[0, :, embed.SIZE // 2].mean() > x[0, :, 5].mean()


def test_search_top_k_and_exclude():
    vecs = np.eye(4, embed.DIM, dtype=np.float32)
    index = embed.Index(["a", "b", "c", "d"], vecs)
    q = vecs[1] + 0.5 * vecs[2]
    assert [i for i, _ in index.search(q, 2)] == ["b", "c"]
    assert [i for i, _ in index.search(q, 1, exclude=["b"])] == ["c"]
    scores = [s for _, s in index.search(q, 4)]
    assert scores == sorted(scores, reverse=True)
    assert scores[0] <= 1.0 + 1e-6


def test_empty_index_returns_nothing():
    index = embed.Index([], np.zeros((0, embed.DIM), np.float32))
    assert index.search(np.ones(embed.DIM), 5) == []


def _write(tmp_path, name, color):
    path = tmp_path / "var" / "refs" / "images" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    img = np.full((64, 64, 3), color, np.uint8)
    path.write_bytes(cv2.imencode(".png", img)[1].tobytes())
    return f"var/refs/images/{name}"


def test_build_is_incremental_and_skips_missing(tmp_path):
    records = [
        {"id": "met:1", "image_file": _write(tmp_path, "红.png", (0, 0, 200))},
        {"id": "met:2", "image_file": _write(tmp_path, "b.png", (200, 0, 0))},
        {"id": "met:3", "image_file": "var/refs/images/missing.png"},
        {"id": "met:4"},
    ]
    bad = tmp_path / "var" / "refs" / "images" / "bad.png"
    bad.write_bytes(b"not an image")
    records.append({"id": "met:5", "image_file": "var/refs/images/bad.png"})

    index = embed.Index([], np.zeros((0, embed.DIM), np.float32))
    calls = []

    def encode(images):
        calls.append(len(images))
        return fake_encode(images)

    stats = embed.build(encode, records, index, root=tmp_path, log=lambda *_: None)
    assert index.ids == ["met:1", "met:2"]
    assert stats == {"done": 2, "missing": 2, "unreadable": 1}
    # 再跑一次：已有的不重算
    stats = embed.build(encode, records, index, root=tmp_path, log=lambda *_: None)
    assert stats["done"] == 0 and calls == [2]
    # 红色查询图最像红色那张（文件名是中文也能读）
    red = np.full((32, 32, 3), (0, 0, 190), np.uint8)
    assert index.search(fake_encode([red])[0], 1)[0][0] == "met:1"


@pytest.mark.parametrize("failure", ["empty", "read", "decode"])
def test_unreadable_image_does_not_block_next_image(tmp_path, monkeypatch, failure):
    bad = tmp_path / "bad.png"
    bad.write_bytes(b"" if failure == "empty" else b"bad")
    records = [
        {"id": "bad", "image_file": bad.name},
        {"id": "good", "image_file": _write(tmp_path, "good.png", (0, 0, 200))},
    ]
    if failure == "read":
        read = Path.read_bytes

        def read_bytes(path):
            if path == bad:
                raise OSError("读取失败")
            return read(path)

        monkeypatch.setattr(Path, "read_bytes", read_bytes)
    elif failure == "decode":
        decode = cv2.imdecode

        def imdecode(data, flags):
            if data.tobytes() == b"bad":
                raise cv2.error("解码失败")
            return decode(data, flags)

        monkeypatch.setattr(cv2, "imdecode", imdecode)

    index = embed.Index.load(tmp_path)
    stats = embed.build(fake_encode, records, index, root=tmp_path)
    assert stats == {"done": 1, "missing": 0, "unreadable": 1}
    assert index.ids == ["good"]


@pytest.mark.parametrize(
    "bad",
    [
        {"ids": "ab"},
        {"ids": ["a", "a"]},
        {"ids": ["a", 1]},
        {"ids": ["a", ""]},
        {"count": 3},
        {"dim": 1},
        {"model": []},
        {"revision": None},
    ],
)
def test_snapshot_rejects_invalid_metadata(tmp_path, bad):
    meta = {
        "model": embed.MODEL,
        "revision": embed.REVISION,
        "ids": ["a", "b"],
        "count": 2,
        "dim": embed.DIM,
    }
    np.savez(
        tmp_path / "vectors.npz",
        vectors=np.eye(2, embed.DIM),
        meta=json.dumps(meta | bad),
    )
    with pytest.raises(ValueError):
        embed.Index.load(tmp_path)


def test_save_load_roundtrip_and_model_change(tmp_path, monkeypatch):
    vecs = embed.normalize(np.random.default_rng(0).normal(size=(3, embed.DIM)))
    index = embed.Index(["x", "y", "z"], vecs)
    index.save(tmp_path)
    back = embed.Index.load(tmp_path)
    assert back.ids == ["x", "y", "z"]
    assert np.allclose(back.vectors, vecs, atol=1e-6)
    meta = back.meta
    assert meta["model"] == embed.MODEL and meta["count"] == 3
    # 模型版本对不上时当作空库，全部重算
    monkeypatch.setattr(embed, "REVISION", "other")
    assert embed.Index.load(tmp_path).ids == []


def test_interrupted_save_resumes_from_last_complete_batch(tmp_path, monkeypatch):
    records = [
        {"id": "red", "image_file": _write(tmp_path, "red.png", (0, 0, 200))},
        {"id": "blue", "image_file": _write(tmp_path, "blue.png", (200, 0, 0))},
    ]

    def save(index):
        index.save(tmp_path)

    def interrupted(file, **arrays):
        file.write(b"incomplete")
        raise KeyboardInterrupt

    index = embed.Index.load(tmp_path)
    embed.build(fake_encode, records[:1], index, root=tmp_path, save=save)
    with monkeypatch.context() as patch:
        patch.setattr(np, "savez", interrupted)
        with pytest.raises(KeyboardInterrupt):
            embed.build(fake_encode, records, index, root=tmp_path, save=save)

    resumed = embed.Index.load(tmp_path)
    assert resumed.ids == ["red"]
    stats = embed.build(fake_encode, records, resumed, root=tmp_path, save=save)
    assert stats["done"] == 1
    saved = embed.Index.load(tmp_path)
    assert saved.ids == ["red", "blue"]
    np.testing.assert_allclose(saved.vectors, index.vectors, atol=1e-6)


def test_legacy_index_is_used_until_first_snapshot(tmp_path):
    meta = {"model": embed.MODEL, "revision": embed.REVISION, "ids": ["a"]}
    (tmp_path / "vectors.json").write_text(json.dumps(meta), encoding="utf-8")
    vectors = np.eye(2, embed.DIM, dtype=np.float32)
    np.save(tmp_path / "vectors.npy", vectors[:1])
    index = embed.Index.load(tmp_path)
    assert index.ids == ["a"]
    index.add(["b"], vectors[1:])
    index.save(tmp_path)
    # 新快照优先，旧文件保持原样。
    assert np.load(tmp_path / "vectors.npy").shape == (1, embed.DIM)
    assert embed.Index.load(tmp_path).ids == ["a", "b"]
    np.testing.assert_array_equal(embed.Index.load(tmp_path).vectors, vectors)


def test_interrupted_legacy_pair_does_not_assign_the_wrong_ids(tmp_path):
    meta = {"model": embed.MODEL, "revision": embed.REVISION, "ids": ["a"]}
    (tmp_path / "vectors.json").write_text(json.dumps(meta), encoding="utf-8")
    np.save(tmp_path / "vectors.npy", np.eye(2, embed.DIM, dtype=np.float32))
    assert embed.Index.load(tmp_path).ids == []


def test_model_source_prefers_local_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("WEN_DINOV2_DIR", str(tmp_path))
    assert embed.model_source() == (embed.MODEL, {"revision": embed.REVISION})
    (tmp_path / "config.json").write_text("{}", encoding="utf-8")
    (tmp_path / "model.safetensors").write_bytes(b"")
    assert embed.model_source() == (str(tmp_path), {"local_files_only": True})
