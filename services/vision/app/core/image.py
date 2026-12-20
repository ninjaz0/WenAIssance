"""仅接 OpenAI Images Edits，模型、提示词、密钥和地址均由服务端决定。"""

import asyncio
import base64
import json
import re
import struct
import time
from datetime import UTC, datetime

import httpx
from starlette.concurrency import run_in_threadpool

from ..vision.imageio import decode
from .errors import ApiError
from .llm import LlmClient
from .settings import Settings
from .upstream import valid_token

ENDPOINT = "https://api.openai.com/v1/images/edits"
MAX_RESPONSE = 16 * 1024 * 1024
MAX_PNG = 12 * 1024 * 1024
PROMPTS = {
    "cleanup": "清稿，去除污渍、拍摄噪点和织物纹理，整理线条与平涂色块，保持原有配色。",
    "fabric": "制作面料质感效果图，在原配色上增加细腻经纬织纹和柔和丝光，不要褶皱、衣物或场景。",
}
INSTRUCTION = "只输出正视的单个可平铺花回，保持原图的宽高比、构图、轮廓、位置和边界衔接。不要文字、边框或新增图案。"


def configured_model(settings: Settings) -> str:
    if (
        settings.image_api_provider != "openai"
        or not valid_token(settings.image_api_key)
        or not re.fullmatch(r"gpt-image-[a-zA-Z0-9.-]{1,64}", settings.image_api_model)
    ):
        raise ApiError(
            503,
            "image_not_configured",
            "图像编辑未启用。请管理员在服务端设置 IMAGE_API_PROVIDER=openai、IMAGE_API_KEY，并检查 IMAGE_API_MODEL。",
        )
    return settings.image_api_model


def read_png(data: bytes):
    """只接受约定的 PNG。先检查 IHDR，再允许 OpenCV 分配像素内存。"""
    if (
        len(data) > MAX_PNG
        or not data.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        or len(data) < 33
    ):
        raise ValueError
    w, h = struct.unpack_from(">II", data, 16)
    if not (0 < w <= 2048 and 0 < h <= 2048 and data[24] == 8):
        raise ValueError
    image = decode(data)
    if image.shape[:2] != (h, w):
        raise ValueError
    return image


def _parse(body):
    result = json.loads(body)
    encoded = result["data"][0]["b64_json"]
    if not isinstance(encoded, str) or len(encoded) > 4 * MAX_PNG // 3:
        raise ValueError
    image = read_png(base64.b64decode(encoded, validate=True))
    # 不把上游返回的任意文本、图片、请求头等写入日志。
    counts = result.get("usage")
    usage = {}
    if isinstance(counts, dict):
        for key in ("input_tokens", "output_tokens", "total_tokens"):
            if type(counts.get(key)) is int:
                usage[key] = counts[key]
    return image, usage


async def edit_cell(llm: LlmClient, cell: bytes, mode: str):
    settings = llm.settings
    model = configured_model(settings)
    day = datetime.now(UTC).date().isoformat()
    budget = llm.budget
    if budget and not await run_in_threadpool(budget.reserve, day):
        raise ApiError(429, "budget_exhausted", "今天的模型调用额度已用完")

    status = usage = None
    error = "interrupted"
    started = time.perf_counter()
    try:
        async with (
            asyncio.timeout(settings.llm_timeout),
            httpx.AsyncClient(
                timeout=settings.llm_timeout,
                trust_env=False,
                follow_redirects=False,
            ) as client,
            client.stream(
                "POST",
                ENDPOINT,
                headers={
                    "Authorization": f"Bearer {settings.image_api_key}",
                    "Accept-Encoding": "identity",
                },
                files={"image[]": ("cell.png", cell, "image/png")},
                data={
                    "model": model,
                    "prompt": PROMPTS[mode] + INSTRUCTION,
                    "output_format": "png",
                    "n": "1",
                },
            ) as response,
        ):
            status = response.status_code
            if status != 200:
                error = "upstream_status"
                if status == 429:
                    raise ApiError(
                        429, "rate_limited", "图像模型已达调用上限，请稍后再试"
                    )
                raise ApiError(
                    502,
                    "image_error",
                    f"图像模型返回 {status}，请检查服务配置或稍后再试",
                )
            # 不自动解压或追踪返回的 URL。即使没有 Content-Length 也限制响应。
            body = bytearray()
            async for chunk in response.aiter_raw():
                if len(body) + len(chunk) > MAX_RESPONSE:
                    raise ValueError
                body.extend(chunk)
        image, usage = await run_in_threadpool(_parse, body)
        error = None
        return image
    except (TimeoutError, httpx.TimeoutException) as exc:
        error = "timeout"
        raise ApiError(
            504, "image_timeout", "图像模型响应超时，本次可能已计费"
        ) from exc
    except httpx.HTTPError as exc:
        error = "network"
        if budget and isinstance(exc, httpx.ConnectError):
            await run_in_threadpool(budget.refund, day)
        raise ApiError(502, "image_unreachable", "无法连接图像模型") from exc
    except (ValueError, TypeError, KeyError, IndexError, RecursionError) as exc:
        error = "bad_response"
        raise ApiError(
            502, "bad_image_response", "图像模型返回的图片损坏、格式不符或过大"
        ) from exc
    finally:
        ms = round((time.perf_counter() - started) * 1000)
        await run_in_threadpool(
            llm.log_usage, f"image-{mode}", model, ms, usage, status, error
        )
