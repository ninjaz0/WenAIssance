"""模型客户端：OpenAI 兼容接口。对外只认 `vision` 和 `text` 两个模型名。

每次向上游发出的请求都在 `var/logs/llm-usage.jsonl` 记一行：别名、真实模型、耗时、
状态码、错误类别和用量。成功、上游报错、超时都记。

设置了 `DAILY_BUDGET` 时，按 UTC 自然日限制调用次数。额度在转发之前预占，
用 SQLite 事务（`var/llm-budget.sqlite3`）保证多线程、多进程并发时不会超支。
结算方式：请求发出即计数，上游报错、超时、返回坏数据都不退回，因为上游可能已经计费；
只有连接没建立（`httpx.ConnectError`）时退回额度。被本服务拒绝的请求（模型名不对、
额度用完、未配置）不占额度。

`/api/llm/chat` 接口在 `routers/llm.py`，建在这之上。
"""

import json
import re
import sqlite3
import time
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import httpx

from .errors import ApiError
from .settings import Settings

ALIASES = ("vision", "text")


def parse_json_reply(content: str):
    """接受纯 JSON 或单个 Markdown 代码块，拒绝夹带的解释文字。"""
    text = content.strip()
    block = re.fullmatch(r"```(?:json)?(.*)```", text, re.IGNORECASE | re.DOTALL)
    return json.loads(block[1] if block else text)


def _today() -> str:
    return datetime.now(UTC).date().isoformat()


class Budget:
    """每日调用额度。`reserve` 原子地检查并占用一次，`refund` 退回一次。"""

    def __init__(self, path: Path, limit: int):
        self.path, self.limit = path, limit

    def _connect(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.execute(
            "CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, used INTEGER NOT NULL)"
        )
        return db

    def reserve(self, day: str | None = None) -> bool:
        day = day or _today()
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT used FROM budget WHERE day = ?", (day,)).fetchone()
            used = row[0] if row else 0
            if used >= self.limit:
                db.execute("ROLLBACK")
                return False
            db.execute(
                "INSERT INTO budget VALUES (?, 1) "
                "ON CONFLICT(day) DO UPDATE SET used = used + 1",
                (day,),
            )
            db.execute("COMMIT")
            return True

    def refund(self, day: str) -> None:
        with closing(self._connect()) as db:
            db.execute(
                "UPDATE budget SET used = MAX(used - 1, 0) WHERE day = ?", (day,)
            )

    def used(self, day: str | None = None) -> int:
        with closing(self._connect()) as db:
            row = db.execute(
                "SELECT used FROM budget WHERE day = ?", (day or _today(),)
            ).fetchone()
            return row[0] if row else 0


class LlmClient:
    def __init__(
        self, settings: Settings, transport: httpx.BaseTransport | None = None
    ):
        self.settings = settings
        self.transport = transport
        self.log_path: Path = settings.var_dir / "logs" / "llm-usage.jsonl"
        self.budget = (
            Budget(settings.var_dir / "llm-budget.sqlite3", settings.daily_budget)
            if settings.daily_budget is not None
            else None
        )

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
        """今天（UTC）日志里记下的上游调用次数，含失败的。"""
        if not self.log_path.exists():
            return 0
        today = _today()
        with self.log_path.open(encoding="utf-8") as f:
            return sum(1 for line in f if line.startswith(f'{{"at": "{today}'))

    def chat(self, body: dict) -> dict:
        """转发一个 OpenAI 兼容的 chat/completions 请求，返回响应体。"""
        alias = body.get("model", "")
        model = self.resolve(alias)
        day = _today()
        if self.budget is not None and not self.budget.reserve(day):
            raise ApiError(429, "budget_exhausted", "今天的模型调用额度已用完")

        url = self.settings.llm_base_url.rstrip("/") + "/chat/completions"
        headers = {}
        if self.settings.llm_api_key:
            headers["Authorization"] = f"Bearer {self.settings.llm_api_key}"
        started = time.perf_counter()

        def elapsed() -> int:
            return round((time.perf_counter() - started) * 1000)

        try:
            # 本机视觉模型直连，避免系统代理转发选区或导致回环请求超时。
            local = httpx.URL(url).host in {"127.0.0.1", "localhost", "::1"}
            with httpx.Client(
                transport=self.transport,
                timeout=self.settings.llm_timeout,
                trust_env=not local,
            ) as client:
                resp = client.post(url, json={**body, "model": model}, headers=headers)
        except httpx.ConnectError as exc:
            self.log_usage(alias, model, elapsed(), None, None, "connect")
            if self.budget is not None:
                self.budget.refund(day)
            raise ApiError(502, "llm_unreachable", "模型接口连不上") from exc
        except httpx.TimeoutException as exc:
            self.log_usage(alias, model, elapsed(), None, None, "timeout")
            raise ApiError(502, "llm_timeout", "模型接口超时") from exc
        except httpx.HTTPError as exc:
            self.log_usage(alias, model, elapsed(), None, None, "network")
            raise ApiError(502, "llm_unreachable", "模型接口连不上") from exc
        ms = elapsed()
        if resp.status_code >= 400:
            self.log_usage(alias, model, ms, None, resp.status_code, "upstream_status")
            raise ApiError(502, "llm_error", f"模型接口返回 {resp.status_code}")
        try:
            data = resp.json()
        except ValueError:
            data = None
        if not isinstance(data, dict):
            self.log_usage(alias, model, ms, None, resp.status_code, "bad_response")
            raise ApiError(502, "llm_bad_response", "模型接口返回的不是 JSON 对象")
        self.log_usage(alias, model, ms, data.get("usage"), resp.status_code, None)
        return data

    def log_usage(self, alias, model, elapsed_ms, usage, status, error) -> None:
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "at": datetime.now(UTC).isoformat(timespec="seconds"),
            "alias": alias,
            "model": model,
            "ms": elapsed_ms,
            "status": status,
            "error": error,
            "usage": usage,
        }
        with self.log_path.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
