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
CASES = json.loads((ROOT / "validation-cases.json").read_text("utf-8"))


def validator(name):
    return Draft202012Validator(
        SCHEMAS[name], registry=REGISTRY, format_checker=FORMATS
    )


def load(path):
    text = path.read_text("utf-8")
    return (
        json.loads(text)
        if path.suffix == ".json"
        else YAML(typ="safe", pure=True).load(text)
    )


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
    check = validator(name)
    data = load(path)
    samples = data if isinstance(data, list) else [data]
    assert samples, "示例数组为空"
    for sample in samples:
        check.validate(sample)


DESIGN = load(FIXTURES / "design" / "demo.json")
RECOGNITION = load(FIXTURES / "recognition" / "met-69767.json")
WENPU = load(FIXTURES / "wenpu" / "derived.json")
ENTRY = load(FIXTURES / "kb-entry" / "meander.yaml")


def test_design_snapshots():
    check = validator("design")
    analysis = load(FIXTURES / "analysis" / "met-69767.json")
    source = {**DESIGN["source"], "analysis": analysis}
    snapshot = {**DESIGN, "source": source, "recognition": RECOGNITION}
    check.validate(DESIGN)
    check.validate(snapshot)
    for invalid in [{"id": analysis["id"]}, {**analysis, "chosen": 3}]:
        assert not check.is_valid(
            {**snapshot, "source": {**source, "analysis": invalid}}
        )
    for invalid in [
        {"motifs": [], "out_of_taxonomy": True},
        {**RECOGNITION, "out_of_taxonomy": True, "kb_cards": ["dragon"]},
    ]:
        assert not check.is_valid({**snapshot, "recognition": invalid})


@pytest.mark.parametrize("kb_id,valid", CASES["kbId"].items())
def test_kb_id(kb_id, valid):
    assert validator("kb-entry").is_valid({**ENTRY, "id": kb_id}) == valid
    check = validator("recognition")
    motifs = [{**RECOGNITION["motifs"][0], "kb": kb_id}]
    assert check.is_valid({**RECOGNITION, "motifs": motifs}) == valid
    assert check.is_valid({**RECOGNITION, "kb_cards": [kb_id]}) == valid


@pytest.mark.parametrize("at,valid", CASES["utcDateTime"].items())
def test_utc_date_time(at, valid):
    design = validator("design")
    assert design.is_valid({**DESIGN, "created": at}) == valid
    assert design.is_valid({**DESIGN, "updated": at}) == valid
    steps = [{**DESIGN["steps"][0], "at": at}]
    assert design.is_valid({**DESIGN, "steps": steps}) == valid
    model = {**RECOGNITION["model"], "at": at}
    assert validator("recognition").is_valid({**RECOGNITION, "model": model}) == valid
    wenpu = validator("wenpu")
    for actor in ("ai", "human"):
        step = {**WENPU["provenance"][actor][0], "at": at}
        provenance = {**WENPU["provenance"], actor: [step]}
        assert wenpu.is_valid({**WENPU, "provenance": provenance}) == valid, actor
