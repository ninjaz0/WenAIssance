"""读取仓库根目录的 `.env` 和环境变量。环境变量优先。"""

import math
import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import dotenv_values

VERSION = "0.1.0"
ROOT = Path(__file__).resolve().parents[4]


def _blank_to_none(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


@dataclass(frozen=True)
class Settings:
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    llm_vision_model: str | None = None
    llm_text_model: str | None = None
    access_code: str | None = None
    daily_budget: int | None = None
    var_dir: Path = field(default_factory=lambda: ROOT / "var")
    contracts_dir: Path = field(default_factory=lambda: ROOT / "contracts")
    llm_timeout: float = 60
    recognize_upstream: str | None = None
    recognize_token: str | None = field(default=None, repr=False)
    recognize_timeout: float = 15
    recognize_revision: str | None = None
    image_api_provider: str | None = None
    image_api_key: str | None = field(default=None, repr=False)
    image_api_model: str = "gpt-image-2.6-flare"

    @property
    def files_dir(self) -> Path:
        """`/files/...` 对应的目录。"""
        return self.var_dir / "files"


def load_settings(env_file: Path | None = None) -> Settings:
    file_values = dotenv_values(env_file or ROOT / ".env")
    merged = {**file_values, **os.environ}

    def get(name: str) -> str | None:
        return _blank_to_none(merged.get(name))

    def timeout(name: str, default: float) -> float:
        try:
            value = float(get(name) or default)
        except ValueError:
            raise ValueError(f"{name} 必须是有限正数（秒）") from None
        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"{name} 必须是有限正数（秒）")
        return value

    budget = get("DAILY_BUDGET")
    var_dir = get("VAR_DIR")
    return Settings(
        llm_base_url=get("LLM_BASE_URL"),
        llm_api_key=get("LLM_API_KEY"),
        llm_vision_model=get("LLM_VISION_MODEL"),
        llm_text_model=get("LLM_TEXT_MODEL"),
        llm_timeout=timeout("LLM_TIMEOUT", Settings.llm_timeout),
        recognize_upstream=get("RECOGNIZE_UPSTREAM"),
        recognize_token=get("RECOGNIZE_TOKEN"),
        recognize_timeout=timeout("RECOGNIZE_TIMEOUT", Settings.recognize_timeout),
        recognize_revision=get("RECOGNIZE_REVISION"),
        image_api_provider=get("IMAGE_API_PROVIDER"),
        image_api_key=get("IMAGE_API_KEY"),
        image_api_model=get("IMAGE_API_MODEL") or Settings.image_api_model,
        access_code=get("ACCESS_CODE"),
        daily_budget=int(budget) if budget else None,
        var_dir=Path(var_dir) if var_dir else ROOT / "var",
    )
