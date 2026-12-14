import json
from pathlib import Path

import pytest
from ruamel.yaml import YAML
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).parent
FIXTURES = ROOT / "fixtures"
SCHEMAS = {
    path.name.removesuffix(".schema.json"): json.loads(path.read_text("utf-8"))
    for path in ROOT.glob("*.schema.json")
}
REGISTRY = Registry().with_resources(
    (schema.get("$id", name + ".schema.json"), DRAFT202012.create_resource(schema))
    for name, schema in SCHEMAS.items()
)
FORMATS = FormatChecker()


@pytest.mark.parametrize("name", SCHEMAS)
def test_schema(name):
    Draft202012Validator.check_schema(SCHEMAS[name])


@pytest.mark.parametrize(
    "path",
    [p for p in FIXTURES.rglob("*") if p.suffix in {".json", ".yaml", ".yml"}],
    ids=lambda p: str(p.relative_to(FIXTURES)),
)
def test_fixture(path):
    name = path.relative_to(FIXTURES).parts[0]
    assert name in SCHEMAS, f"缺少对应的 schema：{name}"
    validator = Draft202012Validator(
        SCHEMAS[name], registry=REGISTRY, format_checker=FORMATS
    )
    text = path.read_text("utf-8")
    data = (
        json.loads(text)
        if path.suffix == ".json"
        else YAML(typ="safe", pure=True).load(text)
    )
    samples = data if isinstance(data, list) else [data]
    assert samples, "示例数组为空"
    for sample in samples:
        validator.validate(sample)
