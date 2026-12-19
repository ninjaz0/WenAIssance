"""把固定的五图演示带到另一台机器。只从白名单取文件，绝不复制整个 var。"""

import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_STORED, BadZipFile, ZipFile

import curated
import playback
from app.core.cache import ResultCache, engine_fingerprint
from app.core.contracts import check_output
from app.core.errors import ApiError
from app.core.settings import Settings
from app.core.storage import Storage
from app.main import create_app
from app.routers.recognize import cache_params
from app.vision import embed
from fastapi.testclient import TestClient

VAR = curated.ROOT / "var"
DEMO = VAR / "demo"
# 与 E1 和向量库实际使用的版本对应。仅分发权重和必要配置，不分发程序、密钥或 Python 环境。
WEIGHTS = {
    "models/dinov2-base/config.json": "f7ff4cfa73d2f70647dbf6950541ad25d73082d54c2e7e9bded160c7656b2a70",
    "models/dinov2-base/model.safetensors": "d73036b56966966d07975d696bde331762f37297e2f095de8cea0040c3aa0841",
    "models/qwen3-vl-2b/Qwen3VL-2B-Instruct-Q4_K_M.gguf": "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae",
    "models/qwen3-vl-2b/mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf": "f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82",
}
NOTICE = (
    "馆藏图片为 CC0，出处见 sources.jsonl。识纹判断及依据为 AI 生成，不能作为人工标签。"
)


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def encode(data):
    return json.dumps(
        data, sort_keys=True, ensure_ascii=False, allow_nan=False
    ).encode()


def compatibility(folder, catalog, *, engine=None):
    # 迁移会改变文件时间。保留语义输入和版本校验，索引文件按内容单独校验。
    params = cache_params(folder / "refs", None, None)
    del params["index"]
    return hashlib.sha256(
        encode(
            [
                engine or engine_fingerprint("recognize"),
                params,
                catalog,
                digest(embed.MANIFEST),
            ]
        )
    ).hexdigest()


def check_index(folder, records):
    index = embed.Index.load(folder / "refs")
    if not index.ids or set(index.ids) != set(records):
        raise ValueError("向量与仓库参考清单不匹配")
    return index


def asset_names(records, catalog, snapshots, full):
    if type(full) is not bool or set(snapshots) != {x["source"]["id"] for x in catalog}:
        raise ValueError("演示模式或精选图编号不匹配")
    names = {"refs/vectors.npz", "sources.jsonl", "snapshots.json"}
    for key, record in records.items():
        if not re.fullmatch(r"met:[0-9]+", key) or record.get("license") != "CC0":
            raise ValueError(f"不能分发未确认的来源 {key}")
        if full:
            names.add(f"refs/images/met-{key[4:]}-web-large.jpg")
    if full:
        names.update(WEIGHTS)
    for entry in catalog:
        key = entry["source"]["id"]
        names.add(entry["image"].lstrip("/"))
        result = snapshots[key]
        check_output("recognition", result)
        if result["model"]["name"] != "qwen3-vl-2b":
            raise ValueError("只迁移指定本机模型的结果")
        curated.validate(result["similar"], key, records)
        for hit in result["similar"]:
            image = f"files/refs/met-{hit['source']['id'][4:]}.jpg"
            if hit["image"] != "/" + image:
                raise ValueError(f"{key} 缺少本地缩略图")
            names.add(image)
    return names


def pack(full=False):
    records, catalog = playback.inputs()
    index = check_index(VAR, records)
    cache = ResultCache(VAR, "recognize", Storage(VAR / "files"))
    snapshots = {}
    for entry in catalog:
        key = entry["source"]["id"]
        raw = (VAR / entry["image"][1:]).read_bytes()
        if raw != (curated.ROOT / records[key]["image_file"]).read_bytes():
            raise ValueError(f"{key} 与馆藏原图不匹配")
        result = cache.get(
            playback.offline_key(VAR, entry, raw), contract="recognition"
        )
        if not result:
            raise ValueError(f"{key} 需先运行 node eval/e3/demo.mjs --check 预热")
        snapshots[key] = result

    names = asset_names(records, catalog, snapshots, full)
    DEMO.mkdir(parents=True, exist_ok=True)
    output = DEMO / ("vision-full.zip" if full else "vision-offline.zip")
    with TemporaryDirectory(dir=DEMO) as tmp:
        stage = Path(tmp)
        # 重新序列化索引，只写已校验的编号和向量。
        index.save(stage / "refs")
        (stage / "snapshots.json").write_bytes(encode(snapshots))
        files = {
            "sources.jsonl": embed.MANIFEST,
            "refs/vectors.npz": stage / "refs/vectors.npz",
            "snapshots.json": stage / "snapshots.json",
        }
        hashes = {}
        with ZipFile(stage / output.name, "w", compression=ZIP_STORED) as archive:
            for name in sorted(names):
                path = files.get(name, VAR / name)
                if not path.resolve().is_relative_to(curated.ROOT) or path.is_symlink():
                    raise ValueError(f"资源路径不合法 {name}")
                hashes[name] = digest(path)
                if name in WEIGHTS and hashes[name] != WEIGHTS[name]:
                    raise ValueError(f"权重与锁定版本不一致 {name}")
                archive.write(path, name)
            archive.writestr(
                "manifest.json",
                encode(
                    {
                        "version": 1,
                        "full": full,
                        "notice": NOTICE,
                        "inputs": compatibility(VAR, catalog),
                        "sha256": hashes,
                    }
                ),
            )
        (stage / output.name).replace(output)
    print(f"{output}  {output.stat().st_size / 1024**2:.1f} MiB")
    print("SHA-256", digest(output))
    return output


def read_json(archive, name):
    if archive.getinfo(name).file_size > 2**20:
        raise ValueError(f"{name} 超出大小限制")
    return json.loads(archive.read(name))


def unpack(archive, folder, records, catalog):
    names = archive.namelist()
    if len(set(names)) != len(names):
        raise ValueError("压缩包内存在重复文件")
    manifest = read_json(archive, "manifest.json")
    accepted = {compatibility(folder, catalog)}
    # #64 只改变推理位置和资料回读。仅这对已复测的版本可迁移旧版五图快照。
    # 仍以当前分类、核验状态、选区和馆藏清单重新计算，后续改算法自动失效。
    if engine_fingerprint("recognize") == "960e65e190458def":
        accepted.add(compatibility(folder, catalog, engine="3c7d9e2a4671a261"))
    if manifest["version"] != 1 or manifest["inputs"] not in accepted:
        raise ValueError(
            "演示包与当前识纹代码、知识库或馆藏清单不一致，请重新预热和打包"
        )
    snapshots = read_json(archive, "snapshots.json")
    expected = asset_names(records, catalog, snapshots, manifest["full"])
    hashes = manifest["sha256"]
    if set(names) != expected | {"manifest.json"} or set(hashes) != expected:
        raise ValueError("演示包包含额外文件或缺少资源")
    if hashes["sources.jsonl"] != digest(embed.MANIFEST):
        raise ValueError("参考清单不匹配")
    if sum(f.file_size for f in archive.infolist()) > 3 * 1024**3:
        raise ValueError("演示包总大小异常")
    # 遍历从本机清单生成的路径，拒绝额外文件，不调用 extractall。
    for name in sorted(expected):
        info = archive.getinfo(name)
        if info.compress_type != ZIP_STORED or (
            name not in WEIGHTS and info.file_size > 32 * 1024**2
        ):
            raise ValueError(f"文件格式或大小异常 {name}")
        dest = folder / name
        dest.parent.mkdir(exist_ok=True, parents=True)
        with archive.open(info) as src, dest.open("xb") as out:
            shutil.copyfileobj(src, out, length=1024**2)
        if (
            digest(dest) != hashes[name]
            or WEIGHTS.get(name, hashes[name]) != hashes[name]
        ):
            raise ValueError(f"文件校验失败 {name}")
    with ZipFile(folder / "refs/vectors.npz") as vectors:
        if set(vectors.namelist()) != {"meta.npy", "vectors.npy"} or any(
            f.compress_type != ZIP_STORED or f.file_size > 32 * 1024**2
            for f in vectors.infolist()
        ):
            raise ValueError("向量文件格式异常")
    check_index(folder, records)
    storage = Storage(folder / "files")
    storage.save("curated/index.json", encode(catalog))
    cache = ResultCache(folder, "recognize", storage)
    for entry in catalog:
        raw = (folder / entry["image"][1:]).read_bytes()
        key = playback.offline_key(folder, entry, raw)
        cache.put(key, snapshots[entry["source"]["id"]])
    return manifest["full"]


def install(source, name, sha256=None):
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,47}", name):
        raise ValueError("目录名请用小写字母、数字或连字符")
    target = DEMO / name
    if target.exists():
        raise ValueError(f"{target} 已存在，请换一个新名称，原数据不会被覆盖")
    if sha256 and digest(source) != sha256.lower():
        raise ValueError("整包 SHA-256 不匹配")
    DEMO.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=DEMO) as tmp:
        stage = Path(tmp) / "data"
        with ZipFile(source) as archive:
            full = unpack(archive, stage, *playback.inputs())
        # 不携带打包机的历史上传、用户点选或设计。按当前版本重建工作图和解纹记录。
        with TestClient(create_app(Settings(var_dir=stage))) as client:
            playback.replay(client)
        stage.rename(target)
    print(f"已导入 {target}")
    print(f"node eval/e3/demo.mjs --name {name}" + ("" if full else " --offline"))
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="op", required=True)
    export = commands.add_parser("pack", help="生成五图演示包")
    export.add_argument(
        "--full", action="store_true", help="附带本地模型权重和完整馆藏图"
    )
    load = commands.add_parser("import", help="校验并导入到新的隔离目录")
    load.add_argument("source", type=Path)
    load.add_argument("--name", required=True)
    load.add_argument("--sha256", help="打包者给出的整包 SHA-256")
    args = parser.parse_args()
    try:
        if args.op == "pack":
            pack(args.full)
        else:
            install(args.source, args.name, args.sha256)
    except (ValueError, KeyError, TypeError, ApiError, OSError, BadZipFile) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
