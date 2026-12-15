"""验证模型接口连通：`uv run python -m app.ping`，供根目录 `pnpm ping:llm` 调用。

依次用 `text` 和 `vision` 发一条很短的消息，打印真实模型名、耗时和回复开头。
任何一个失败就以非零状态退出。调用会计入用量日志和每日额度。
"""

import sys
import time

from .core.errors import ApiError
from .core.llm import ALIASES, LlmClient
from .core.settings import load_settings

PROMPT = [{"role": "user", "content": "只回复 ok"}]


def ping(client: LlmClient, out=print) -> bool:
    ok = True
    for alias in ALIASES:
        started = time.perf_counter()
        try:
            data = client.chat({"model": alias, "messages": PROMPT, "max_tokens": 8})
            content = (data.get("choices") or [{}])[0].get("message", {}).get("content")
            if not isinstance(content, str):
                raise ApiError(
                    502, "llm_bad_response", "响应里没有 choices[0].message.content"
                )
        except ApiError as err:
            out(f"✗ {alias}：{err.code}，{err.message}")
            ok = False
            continue
        ms = round((time.perf_counter() - started) * 1000)
        model = client.resolve(alias)
        out(f"✓ {alias} → {model}，{ms} ms，回复：{content.strip()[:40]}")
    return ok


def main() -> int:
    return 0 if ping(LlmClient(load_settings())) else 1


if __name__ == "__main__":
    sys.exit(main())
