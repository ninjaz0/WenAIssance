"""结果缓存（PLAN 6.5：精选图的识纹和解纹结果按图片哈希缓存）。

- 键：图片字节的 SHA-256，加上影响结果的参数（框选、尺寸、出处）和算法指纹。
  算法代码或色名表一改，指纹就变，旧缓存自然失效，不会返回旧算法的结果。
- 值：第一次的完整结果，存在 `var/cache/<种类>/<键>.json`。
- 命中时检查结果引用的 `/files/...` 文件都还在；被清理过就当没命中，重新算。
- 演示时须明示缓存（docs/demo-script.md），命中的结果里加一条警告。

解纹页上传前会用 canvas 把图片重新编码成 JPEG（统一 EXIF 方向），上传的字节取决于浏览器，
所以不能用脚本按原图预热。离线演示的做法：在演示电脑的浏览器里联网把精选图各走一遍，
结果写进 `var/cache/`，之后断网照样命中。换浏览器或浏览器升级后要重走一遍。
解纹本身全在本机算，不缓存也不需要联网；需要离线缓存的主要是识纹。
"""

import hashlib
import json
import os
import tempfile
from functools import cache
from pathlib import Path

from .contracts import contract_errors
from .errors import ApiError
from .storage import Storage

APP = Path(__file__).resolve().parents[1]
ROOT = APP.parents[2]
HIT_WARNING = "同一张图和框选此前分析过，本次直接使用缓存结果"


@cache
def engine_fingerprint(kind: str = "analyze") -> str:
    """两个接口只跟踪自己的输入，调整识纹提示词不会重算整套 E1。"""
    h = hashlib.sha256()
    vision = APP / "vision"
    files = [APP / "routers" / f"{kind}.py", vision / "imageio.py"]
    if kind == "recognize":
        files += [vision / "recognition.py", vision / "embed.py"]
    else:
        files += sorted(
            p
            for p in vision.glob("*.py")
            if p.name not in {"imageio.py", "recognition.py", "embed.py"}
        )
        colors = ROOT / "data" / "colors" / "traditional.csv"
        if colors.exists():
            files.append(colors)
    for path in files:
        h.update(path.name.encode())
        h.update(path.read_bytes())
    return h.hexdigest()[:16]


def make_key(data: bytes, params: dict, *, kind: str = "analyze") -> str:
    """图片字节 + 参数（按键排序的 JSON）+ 算法指纹。"""
    h = hashlib.sha256()
    h.update(hashlib.sha256(data).digest())
    h.update(json.dumps(params, sort_keys=True, ensure_ascii=False).encode())
    h.update(engine_fingerprint(kind).encode())
    return h.hexdigest()[:32]


def _file_urls(value) -> list[str]:
    if isinstance(value, str):
        return [value] if value.startswith("/files/") else []
    if isinstance(value, dict):
        return [u for v in value.values() for u in _file_urls(v)]
    if isinstance(value, list):
        return [u for v in value for u in _file_urls(v)]
    return []


class ResultCache:
    def __init__(self, var_dir: Path, kind: str, storage: Storage):
        self.dir = var_dir / "cache" / kind
        self.storage = storage

    def _path(self, key: str) -> Path:
        return self.dir / f"{key}.json"

    def get(self, key: str, *, contract: str) -> dict | None:
        path = self._path(key)
        try:
            result = json.loads(path.read_text("utf-8"))
            # 旧版或损坏的缓存即使能解析成 JSON，也不一定是有效的接口结果。
            if not isinstance(result, dict) or contract_errors(contract, result):
                return None
            for url in _file_urls(result):
                if not self.storage.path_for(url.removeprefix("/files/")).is_file():
                    return None
        except (OSError, ValueError, ApiError):
            return None
        return result

    def put(self, key: str, result: dict) -> None:
        """先写临时文件再替换，并发请求或中途中断都不会留下半个文件。"""
        self.dir.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.dir, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
                json.dump(result, f, ensure_ascii=False)
            os.replace(tmp, self._path(key))
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
