"""视觉服务入口。`uv run uvicorn app.main:app --reload --port 8000`。

`app/routers/` 下每个文件里的 `router` 会被自动加载，加接口只需要加文件。
"""

import importlib
import logging
import os
import pkgutil
from pathlib import Path
from types import ModuleType

from fastapi import APIRouter, FastAPI
from fastapi.staticfiles import StaticFiles

from .core.access import AccessCodeMiddleware
from .core.errors import install_error_handlers
from .core.llm import LlmClient
from .core.settings import VERSION, Settings, load_settings
from .core.storage import Storage

log = logging.getLogger("vision")


def _is_upload(path: str) -> bool:
    # Windows 路径可能使用反斜杠、不同大小写或末尾空格和点。
    top = path.replace("\\", "/").partition("/")[0]
    return top.rstrip(" .").casefold() == "uploads"


class PublicFiles(StaticFiles):
    """旧版本保留的原始上传不对外提供，仍允许访问工作图等公开资源。"""

    def __init__(self, directory: Path):
        self.root = directory.resolve()
        super().__init__(directory=self.root)

    def lookup_path(self, path: str) -> tuple[str, os.stat_result | None]:
        if _is_upload(path):
            return "", None
        # 保留 StaticFiles 的目录边界检查，再核对符号链接等解析后的真实位置。
        full_path, stat = super().lookup_path(path)
        if stat and _is_upload(Path(full_path).relative_to(self.root).as_posix()):
            return "", None
        return full_path, stat


def load_routers(package: ModuleType) -> list[tuple[str, APIRouter]]:
    """按文件名顺序导入包里的模块，收集每个模块的 `router`。"""
    found = []
    for info in sorted(pkgutil.iter_modules(package.__path__), key=lambda i: i.name):
        if info.name.startswith("_"):
            continue
        module = importlib.import_module(f"{package.__name__}.{info.name}")
        router = getattr(module, "router", None)
        if isinstance(router, APIRouter):
            found.append((info.name, router))
        else:
            log.warning("routers/%s.py 没有导出 router，已跳过", info.name)
    return found


def create_app(
    settings: Settings | None = None, routers: ModuleType | None = None
) -> FastAPI:
    settings = settings or load_settings()
    if routers is None:
        from . import routers as default_routers

        routers = default_routers

    app = FastAPI(title="纹艺复兴视觉服务", version=VERSION)
    app.state.settings = settings
    app.state.storage = Storage(settings.files_dir)
    app.state.llm = LlmClient(settings)

    install_error_handlers(app)
    app.add_middleware(AccessCodeMiddleware, access_code=settings.access_code)

    loaded = []
    for name, router in load_routers(routers):
        app.include_router(router)
        loaded.append(name)
    app.state.routers = loaded

    app.mount("/files", PublicFiles(settings.files_dir), name="files")
    return app


app = create_app()
