"""完整站点入口。保留视觉服务的路由、生命周期、访问码、额度和文件隔离。"""

import math
import os
import re
from collections import deque
from dataclasses import replace
from time import monotonic

import httpx
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.responses import FileResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from app.core import upstream
from app.core.access import OPEN_METHODS
from app.core.errors import ApiError, error_response
from app.core.image import configured_model
from app.core.llm import LlmClient
from app.core.settings import ROOT, load_settings
from app.main import create_app as create_vision

DIST = ROOT / "apps/web/dist"


class WriteLimit:
    """单进程滑动窗口。只在事件循环中同步更新，队列不超过站点上限。"""

    def __init__(self, per_ip=60, total=240):
        self.per_ip, self.total = per_ip, total
        self.recent = deque()

    def retry_after(self, peer, now):
        while self.recent and self.recent[0][0] <= now - 60:
            self.recent.popleft()
        if len(self.recent) >= self.total:
            return math.ceil(self.recent[0][0] + 60 - now)
        matches = [t for t, ip in self.recent if ip == peer]
        if len(matches) >= self.per_ip:
            return math.ceil(matches[0] + 60 - now)
        self.recent.append((now, peer))
        return 0


def vision():
    settings = load_settings()
    if not upstream.valid_token(settings.access_code):
        raise ValueError("ACCESS_CODE 须为非空、不含空格的可打印 ASCII")
    if settings.daily_budget is None or settings.daily_budget < 0:
        raise ValueError("须设置非负 DAILY_BUDGET，离线模式填 0")
    origin = os.getenv("PUBLIC_ORIGIN")
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if origin and (
        len(origin) > len("https://") + 253
        or not re.fullmatch(rf"https://{label}(?:\.{label})+", origin)
    ):
        raise ValueError("PUBLIC_ORIGIN 须为使用标准端口的 HTTPS 域名，不带路径")
    if settings.access_code in (
        settings.recognize_token,
        settings.llm_api_key,
        settings.image_api_key,
    ):
        raise ValueError("访问码不能复用服务端密钥")
    if settings.image_api_provider or settings.image_api_key:
        try:
            configured_model(settings)
        except ApiError as exc:
            raise ValueError("请检查可选图像编辑的服务商、密钥与模型名称") from exc
    if settings.recognize_upstream or settings.recognize_token:
        upstream.endpoint(settings)
    if settings.llm_base_url or settings.llm_text_model:
        url = httpx.URL(settings.llm_base_url or "")
        if (
            not settings.llm_text_model
            or not url.host
            or url.userinfo
            or url.query
            or url.fragment
            or not (
                url.scheme == "https"
                or (
                    url.scheme == "http"
                    and url.host in {"localhost", "127.0.0.1", "::1"}
                )
            )
        ):
            raise ValueError("请检查文本模型名称与 HTTPS 服务地址")
    name = os.getenv("DEMO_NAME")
    if not name:
        return create_vision(settings)
    if not re.fullmatch("[a-z0-9][a-z0-9-]{0,47}", name):
        raise ValueError("DEMO_NAME 须为导入时使用的目录名")
    demo = settings.var_dir / "demo" / name
    if not (demo / "files/curated/index.json").is_file():
        raise ValueError("请先在运行卷导入五图包，再启用 DEMO_NAME")
    api = create_vision(replace(settings, var_dir=demo))
    # 各演示包隔离图片和缓存，切换版本仍用同一个 UTC 额度库和调用日志。
    api.state.llm = LlmClient(settings)
    return api


def create_app():
    api = vision()
    limit = WriteLimit()
    index = DIST / "index.html"
    if not index.is_file():
        raise ValueError("请先构建前端")

    async def page(request):
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    web = Starlette(
        routes=[
            Mount("/assets", app=StaticFiles(directory=DIST / "assets")),
            Route("/{path:path}", page),
        ]
    )

    async def site(scope, receive, send):
        if scope["type"] != "http":
            return await api(scope, receive, send)
        group = scope["path"].split("/", 2)[1]
        if group not in {"api", "files"}:
            return await web(scope, receive, send)
        if scope["method"] not in OPEN_METHODS:
            # 仅 Caddy 发布端口，入口覆盖客户端传入的同名请求头。
            peer = Headers(scope=scope).get("x-wen-peer") or scope["client"][0]
            wait = limit.retry_after(peer, monotonic())
            if wait:
                response = error_response(
                    429, "rate_limited", "请求过于频繁，请稍后再试"
                )
                response.headers["Retry-After"] = str(wait)
                return await response(scope, receive, send)
        return await api(scope, receive, send)

    return site
