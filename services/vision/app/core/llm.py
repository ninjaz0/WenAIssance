"""模型客户端：OpenAI 兼容接口。对外只认 `vision` 和 `text` 两个模型名。

每次调用把模型、耗时、用量追加到 `var/logs/llm-usage.jsonl`。
设置了 `DAILY_BUDGET` 时，当天（UTC）调用次数到上限后拒绝调用。
`/api/llm/chat` 接口在 `routers/llm.py`，建在这之上。
"""

import json
import time
from datetime import UTC, datetime
from pathlib import Path

import httpx

from .errors import ApiError
from .settings import Settings

ALIASES = ("vision", "text")


class LlmClient:
    def __init__(
        self, settings: Settings, transport: httpx.BaseTransport | None = None
    ):
        self.settings = settings
        self.transport = transport
        self.log_path: Path = settings.var_dir / "logs" / "llm-usage.jsonl"

    def resolve(self, alias: str) -> str:
        if alias not in ALIASES:
            raise ApiError(422, "bad_model", "model 只能是 vision 或 text")
        model = (
            self.settings.llm_vision_model
            if alias == "vision"
            else self.settings.llm_text_model
        )
        if not model or not self.settings.llm_base_url:
            raise ApiError(503, "llm_not_configured", "服务端没有配置模型接口")
        return model

    def calls_today(self) -> int:
        if not self.log_path.exists():
            return 0
        today = datetime.now(UTC).date().isoformat()
        with self.log_path.open(encoding="utf-8") as f:
            return sum(1 for line in f if line.startswith(f'{{"at": "{today}'))

    def chat(self, body: dict) -> dict:
        """转发一个 OpenAI 兼容的 chat/completions 请求，返回响应体。"""
        alias = body.get("model", "")
        model = self.resolve(alias)
        budget = self.settings.daily_budget
        if budget is not None and self.calls_today() >= budget:
            raise ApiError(429, "budget_exhausted", "今天的模型调用额度已用完")

        url = self.settings.llm_base_url.rstrip("/") + "/chat/completions"
        headers = {}
        if self.settings.llm_api_key:
            headers["Authorization"] = f"Bearer {self.settings.llm_api_key}"
        started = time.perf_counter()
        try:
            with httpx.Client(transport=self.transport, timeout=60) as client:
                resp = client.post(url, json={**body, "model": model}, headers=headers)
        except httpx.HTTPError as exc:
            raise ApiError(502, "llm_unreachable", f"模型接口连不上：{exc}") from exc
        elapsed = round((time.perf_counter() - started) * 1000)
        if resp.status_code >= 400:
            self._log(alias, model, elapsed, None, resp.status_code)
            raise ApiError(502, "llm_error", f"模型接口返回 {resp.status_code}")
        try:
            data = resp.json()
        except ValueError:
            data = None
        if not isinstance(data, dict):
            self._log(alias, model, elapsed, None, resp.status_code)
            raise ApiError(502, "llm_bad_response", "模型接口返回的不是 JSON 对象")
        self._log(alias, model, elapsed, data.get("usage"), resp.status_code)
        return data

    def _log(self, alias, model, elapsed_ms, usage, status) -> None:
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "at": datetime.now(UTC).isoformat(timespec="seconds"),
            "alias": alias,
            "model": model,
            "ms": elapsed_ms,
            "status": status,
            "usage": usage,
        }
        with self.log_path.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
