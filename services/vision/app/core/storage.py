"""运行时文件存储。所有文件写在 `var/files/` 下，对外用 `/files/...` 相对地址。"""

from pathlib import Path, PurePosixPath

from .errors import ApiError


class Storage:
    def __init__(self, files_dir: Path):
        self.files_dir = files_dir
        files_dir.mkdir(parents=True, exist_ok=True)

    def path_for(self, relative: str) -> Path:
        """把 `cells/an_x.png` 这类相对路径换成磁盘路径，拒绝跳出存储目录。"""
        parts = PurePosixPath(relative.replace("\\", "/")).parts
        if not parts or any(p in ("..", "") for p in parts) or parts[0] == "/":
            raise ApiError(400, "bad_path", f"非法的文件路径：{relative}")
        target = self.files_dir.joinpath(*parts).resolve()
        if not target.is_relative_to(self.files_dir.resolve()):
            raise ApiError(400, "bad_path", f"非法的文件路径：{relative}")
        return target

    def save(self, relative: str, data: bytes) -> str:
        """写入文件，返回 `/files/...` 地址。"""
        target = self.path_for(relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return self.url_for(relative)

    @staticmethod
    def url_for(relative: str) -> str:
        return "/files/" + relative.replace("\\", "/").lstrip("/")
