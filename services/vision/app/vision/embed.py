"""参考图库的视觉向量（PLAN 第 4 节：DINOv2 ViT-B + numpy 余弦相似度）。

- 编码器：facebook/dinov2-base（Apache-2.0），锁定版本，取 CLS 向量并做 L2 归一化。
- 库：var/refs/vectors.npz 同时保存向量（N×768，float32）、编号、模型和版本。
  每批原子替换一次，中断后从上次完整保存处续算。兼容旧版 .json 和 .npy，均不进仓库。
- 查询：算查询图的向量，与库做点积取前 k。库只有一两千张，不需要向量数据库。

模型权重优先从本地目录加载：环境变量 WEN_DINOV2_DIR 指定的目录，没有就用
var/models/dinov2-base/（放 config.json 和 model.safetensors，来自锁定的版本）；
都没有才从 Hugging Face 下载。网络不稳或要离线演示时，先把权重下到本地目录。

torch 和 transformers 在可选依赖组 embed 里，默认不装：

    uv sync --directory services/vision --group embed
    uv run --directory services/vision --group embed python -m app.vision.embed build
    uv run --directory services/vision --group embed python -m app.vision.embed query 图片路径
"""

import argparse
import json
import os
import sys
import time
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

MODEL = "facebook/dinov2-base"
REVISION = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"
DIM = 768
SIZE = 224
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

ROOT = Path(__file__).resolve().parents[4]
MANIFEST = ROOT / "data" / "refs" / "manifest.jsonl"
REFS = ROOT / "var" / "refs"
LOCAL_MODEL = ROOT / "var" / "models" / "dinov2-base"

Encode = Callable[[list[np.ndarray]], np.ndarray]


def preprocess(bgr: np.ndarray) -> np.ndarray:
    """短边缩到 256、居中裁 224、按 ImageNet 均值方差归一，返回 3×224×224。"""
    h, w = bgr.shape[:2]
    k = 256 / min(h, w)
    img = cv2.resize(
        bgr,
        (max(SIZE, round(w * k)), max(SIZE, round(h * k))),
        interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC,
    )
    h, w = img.shape[:2]
    y, x = (h - SIZE) // 2, (w - SIZE) // 2
    img = img[y : y + SIZE, x : x + SIZE, ::-1].astype(np.float32) / 255
    return ((img - MEAN) / STD).transpose(2, 0, 1)


def normalize(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, np.float32)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def model_source() -> tuple[str, dict]:
    """权重从哪里加载：本地目录（不联网）或 Hugging Face 的锁定版本。"""
    local = Path(os.environ.get("WEN_DINOV2_DIR") or LOCAL_MODEL)
    if (local / "config.json").exists() and (local / "model.safetensors").exists():
        return str(local), {"local_files_only": True}
    return MODEL, {"revision": REVISION}


class Dinov2:
    """DINOv2 编码器，首次使用时加载（从 Hugging Face 下载约 350 MB）。"""

    def __init__(self, threads: int | None = None, warmup: bool = True):
        import torch
        from transformers import AutoModel

        if threads:
            torch.set_num_threads(threads)
        self.torch = torch
        source, kwargs = model_source()
        self.model = AutoModel.from_pretrained(
            source, use_safetensors=True, **kwargs
        ).eval()
        if warmup:
            # CPU 上第一次推理要初始化算子，实测约 30 秒，之后每张约 0.2 秒。
            # 载入时先空跑一次，第一个查询就不用等。
            self([np.zeros((SIZE, SIZE, 3), np.uint8)])

    def __call__(self, images: list[np.ndarray]) -> np.ndarray:
        batch = np.stack([preprocess(img) for img in images])
        with self.torch.inference_mode():
            out = self.model(pixel_values=self.torch.from_numpy(batch))
        return normalize(out.pooler_output.numpy())


class Index:
    """参考图向量库：编号与向量一一对应，向量已归一化。"""

    def __init__(self, ids: list[str], vectors: np.ndarray, meta: dict | None = None):
        if len(ids) != len(vectors):
            raise ValueError("编号和向量数量不一致")
        self.ids = list(ids)
        self.vectors = normalize(vectors.reshape(len(ids), -1)) if ids else vectors
        self.meta = meta or {}

    @classmethod
    def load(cls, folder: Path = REFS) -> "Index":
        empty = cls([], np.zeros((0, DIM), np.float32))
        snapshot = folder / "vectors.npz"
        legacy = not snapshot.exists()
        if not legacy:
            with np.load(snapshot, allow_pickle=False) as data:
                meta = json.loads(data["meta"].item())
                vectors = data["vectors"]
        else:
            # 仅在首次迁移时读取旧库。旧版写到一半时无法确认行号，宁可重算。
            meta_path, vec_path = folder / "vectors.json", folder / "vectors.npy"
            if not meta_path.exists() or not vec_path.exists():
                return empty
            try:
                meta = json.loads(meta_path.read_text("utf-8"))
                vectors = np.load(vec_path, allow_pickle=False)
            except (ValueError, EOFError):
                print("旧版向量库不完整，需要重新构建", file=sys.stderr)
                return empty
        if not isinstance(meta, dict) or not all(
            isinstance(meta.get(field), str) and meta[field].strip()
            for field in ("model", "revision")
        ):
            raise ValueError("向量索引元数据缺少模型或版本")
        if meta["model"] != MODEL or meta["revision"] != REVISION:
            return empty  # 换了模型，全部重算
        ids = meta.get("ids")
        if (
            not isinstance(ids, list)
            or not all(isinstance(key, str) and key.strip() for key in ids)
            or len(set(ids)) != len(ids)
            or any(
                type(meta.get(field)) is not int or meta[field] != expected
                for field, expected in (("count", len(ids)), ("dim", DIM))
                if not legacy or field in meta
            )
            or vectors.shape != (len(ids), DIM)
            or not np.issubdtype(vectors.dtype, np.floating)
            or not np.isfinite(vectors).all()
        ):
            if legacy:
                print("旧版编号与向量不匹配，需要重新构建", file=sys.stderr)
                return empty
            raise ValueError("向量索引的编号、维度或数据无效")
        return cls(ids, vectors, meta)

    def save(self, folder: Path = REFS) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        meta = {
            "model": MODEL,
            "revision": REVISION,
            "dim": DIM,
            "count": len(self.ids),
            "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "ids": self.ids,
        }
        # 在同一文件系统写完并关闭快照，再一次性替换，读者只会看到完整批次。
        with TemporaryDirectory(dir=folder) as staging:
            pending = Path(staging) / "vectors.npz"
            with pending.open("wb") as file:
                np.savez(
                    file,
                    vectors=self.vectors,
                    meta=json.dumps(meta, ensure_ascii=False),
                )
                file.flush()
                os.fsync(file.fileno())
            pending.replace(folder / "vectors.npz")

    def add(self, ids: list[str], vectors: np.ndarray) -> None:
        self.ids += ids
        self.vectors = np.concatenate(
            [self.vectors.reshape(-1, DIM), normalize(vectors)]
        )

    def search(
        self, vector: np.ndarray, k: int = 5, exclude: Iterable[str] = ()
    ) -> list[tuple[str, float]]:
        """余弦相似度前 k 名。exclude 里的编号不返回（评测时剔除测试图本身）。"""
        if not self.ids:
            return []
        scores = self.vectors @ normalize(vector).reshape(-1)
        skip = set(exclude)
        out = []
        for i in np.argsort(-scores):
            if self.ids[i] in skip:
                continue
            out.append((self.ids[i], float(scores[i])))
            if len(out) == k:
                break
        return out


def load_manifest(path: Path = MANIFEST) -> list[dict]:
    rows = []
    for line in path.read_text("utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def read_image(path: Path) -> np.ndarray | None:
    """按字节读，Windows 中文路径也能读。"""
    try:
        data = np.frombuffer(path.read_bytes(), np.uint8)
        return cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None
    except (OSError, cv2.error):
        return None


def build(
    encode: Encode,
    records: list[dict],
    index: Index,
    root: Path = ROOT,
    batch: int = 16,
    save: Callable[[Index], None] | None = None,
    log=print,
) -> dict:
    """给清单里还没有向量、本机有图的记录算向量，每批之后保存一次。"""
    have = set(index.ids)
    todo = [
        r
        for r in records
        if r["id"] not in have
        and r.get("image_file")
        and (root / r["image_file"]).exists()
    ]
    stats = {"done": 0, "missing": 0, "unreadable": 0}
    stats["missing"] = sum(
        1
        for r in records
        if r["id"] not in have
        and not (r.get("image_file") and (root / r["image_file"]).exists())
    )
    for start in range(0, len(todo), batch):
        ids, images = [], []
        for rec in todo[start : start + batch]:
            img = read_image(root / rec["image_file"])
            if img is None:
                stats["unreadable"] += 1
                continue
            ids.append(rec["id"])
            images.append(img)
        if images:
            index.add(ids, encode(images))
            stats["done"] += len(ids)
            if save:
                save(index)
        log(f"已算 {stats['done']}/{len(todo)}")
    return stats


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="参考图库的视觉向量")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("build", help="给清单里本机有图的记录算向量，已有的跳过")
    q = sub.add_parser("query", help="查一张图最相似的参考图")
    q.add_argument("image", type=Path)
    q.add_argument("-k", type=int, default=5)
    args = p.parse_args(argv)

    index = Index.load()
    started = time.perf_counter()
    encode = Dinov2()
    print(f"模型载入 {time.perf_counter() - started:.1f} 秒", file=sys.stderr)
    if args.cmd == "build":
        stats = build(encode, load_manifest(), index, save=lambda ix: ix.save())
        index.save()
        print(
            f"新算 {stats['done']} 条，库里共 {len(index.ids)} 条；"
            f"本机缺图 {stats['missing']} 条，读不出 {stats['unreadable']} 条"
        )
        return 0
    path = args.image
    if not path.exists() and (ROOT / path).exists():
        path = ROOT / path  # uv run --directory 会切换目录，相对路径按仓库根目录找
    img = read_image(path) if path.exists() else None
    if img is None:
        print(f"读不出图片：{args.image}", file=sys.stderr)
        return 1
    records = {r["id"]: r for r in load_manifest()}
    t0 = time.perf_counter()
    hits = index.search(encode([img])[0], args.k)
    ms = (time.perf_counter() - t0) * 1000
    for ref_id, score in hits:
        rec = records.get(ref_id, {})
        print(f"{score:.3f}  {ref_id}  {rec.get('title', '')}  {rec.get('url', '')}")
    print(
        f"查询 {ms:.0f} 毫秒（不含模型载入），库里共 {len(index.ids)} 条",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
