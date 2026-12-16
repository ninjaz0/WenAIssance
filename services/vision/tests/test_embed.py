"""参考图向量库：预处理、检索、增量构建和存取。不需要 torch，编码器用假的代替。"""

import json

import cv2
import numpy as np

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


def test_save_load_roundtrip_and_model_change(tmp_path):
    vecs = embed.normalize(np.random.default_rng(0).normal(size=(3, embed.DIM)))
    index = embed.Index(["x", "y", "z"], vecs)
    index.save(tmp_path)
    back = embed.Index.load(tmp_path)
    assert back.ids == ["x", "y", "z"]
    assert np.allclose(back.vectors, vecs, atol=1e-6)
    meta = json.loads((tmp_path / "vectors.json").read_text("utf-8"))
    assert meta["model"] == embed.MODEL and meta["count"] == 3
    # 模型版本对不上时当作空库，全部重算
    meta["revision"] = "other"
    (tmp_path / "vectors.json").write_text(json.dumps(meta), encoding="utf-8")
    assert embed.Index.load(tmp_path).ids == []


def test_model_source_prefers_local_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("WEN_DINOV2_DIR", str(tmp_path))
    assert embed.model_source() == (embed.MODEL, {"revision": embed.REVISION})
    (tmp_path / "config.json").write_text("{}", encoding="utf-8")
    (tmp_path / "model.safetensors").write_bytes(b"")
    assert embed.model_source() == (str(tmp_path), {"local_files_only": True})
