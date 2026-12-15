"""用 `contracts/*.schema.json` 校验接口进出的数据。字段定义只认 schema，不在这里另写。"""

import json
from functools import cache
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry
from referencing.jsonschema import DRAFT202012

from .errors import ApiError
from .settings import ROOT


@cache
def _validators(contracts_dir: Path) -> dict[str, Draft202012Validator]:
    schemas = {
        p.name.removesuffix(".schema.json"): json.loads(p.read_text("utf-8"))
        for p in sorted(contracts_dir.glob("*.schema.json"))
    }
    registry = Registry().with_resources(
        (s.get("$id", n + ".schema.json"), DRAFT202012.create_resource(s))
        for n, s in schemas.items()
    )
    return {
        name: Draft202012Validator(
            schema, registry=registry, format_checker=FormatChecker()
        )
        for name, schema in schemas.items()
    }


def contract_names(contracts_dir: Path = ROOT / "contracts") -> list[str]:
    return list(_validators(contracts_dir))


def contract_errors(
    name: str, data: object, contracts_dir: Path = ROOT / "contracts"
) -> list[str]:
    """返回所有校验错误的说明；空列表表示通过。"""
    validators = _validators(contracts_dir)
    if name not in validators:
        raise KeyError(f"没有名为 {name} 的契约")
    return [
        f"{'/'.join(str(p) for p in err.absolute_path) or '(根)'}: {err.message}"
        for err in validators[name].iter_errors(data)
    ]


def check_input(name: str, data: object) -> None:
    """请求数据不合契约时返回 422。"""
    errors = contract_errors(name, data)
    if errors:
        raise ApiError(422, "contract_invalid", f"{name}：" + "; ".join(errors[:5]))


def check_output(name: str, data: object) -> None:
    """自己产出的数据不合契约是服务的错，返回 500，避免把坏数据交给前端。"""
    errors = contract_errors(name, data)
    if errors:
        raise ApiError(500, "contract_violation", f"{name}：" + "; ".join(errors[:5]))
