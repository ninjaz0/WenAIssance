"""模型代理（基座第 6 节）：前端和 Agent 的模型调用一律走这里，密钥只在服务端。

请求体是 OpenAI 兼容的 chat/completions 请求，`model` 只能是 `vision` 或 `text`，
由服务换成 `.env` 里配置的真实模型名。响应原样返回上游的 OpenAI 兼容响应。
"""

from fastapi import APIRouter, Body, Request
from starlette.concurrency import run_in_threadpool

from ..core.errors import ApiError

router = APIRouter(tags=["llm"])


def _check_request(body: dict) -> None:
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise ApiError(422, "invalid_input", "messages 必须是非空数组")
    if not all(isinstance(m, dict) for m in messages):
        raise ApiError(422, "invalid_input", "messages 的每一项都必须是对象")
    if body.get("stream"):
        raise ApiError(422, "stream_unsupported", "暂不支持流式输出，请去掉 stream")


@router.post("/api/llm/chat")
async def chat(request: Request, body: dict = Body(...)) -> dict:
    _check_request(body)
    # 上游请求是同步的，放到线程池里，避免阻塞其他接口。
    return await run_in_threadpool(request.app.state.llm.chat, body)
