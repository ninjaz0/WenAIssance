"""recognition 契约：与 recognition.test.ts 同一组用例，确认 Python 与 Ajv 判断一致。"""

import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).parent
SCHEMAS = [json.loads(p.read_text("utf-8")) for p in ROOT.glob("*.schema.json")]
REGISTRY = Registry().with_resources(
    (schema["$id"], DRAFT202012.create_resource(schema)) for schema in SCHEMAS
)
VALIDATOR = Draft202012Validator(
    next(s for s in SCHEMAS if s["$id"].endswith("/recognition.schema.json")),
    registry=REGISTRY,
    format_checker=FormatChecker(),
)


def load(name):
    return json.loads((ROOT / "fixtures" / "recognition" / name).read_text("utf-8"))


HIT = load("met-69767.json")
NONE = load("out-of-taxonomy.json")
SIMILAR = HIT["similar"][0]


def variant(base, **changes):
    sample = copy.deepcopy(base)
    sample.update(changes)
    return sample


def with_source(**changes):
    source = {**SIMILAR["source"], **changes}
    source = {k: v for k, v in source.items() if v is not None}
    return variant(HIT, similar=[{**SIMILAR, "source": source}])


VALID = {
    "示例：命中": HIT,
    "示例：不在 24 类": NONE,
    "多余字段": variant(HIT, extra=1),
    "已核验知识卡": variant(HIT, kb_cards=["dragon"]),
    "本地缩略图": variant(
        HIT, similar=[{**SIMILAR, "image": "/files/refs/met-67953.jpg"}]
    ),
}

INVALID = {
    "母题超过 3 个": variant(HIT, motifs=HIT["motifs"] * 2),
    "置信度大于 1": variant(HIT, motifs=[{**HIT["motifs"][0], "confidence": 1.2}]),
    "在 24 类之内却没有母题": variant(HIT, motifs=[]),
    "知识库编号带大写": variant(HIT, kb_cards=["Dragon"]),
    "知识库编号末尾换行": variant(HIT, kb_cards=["dragon\n"]),
    "知识卡重复": variant(HIT, kb_cards=["dragon", "dragon"]),
    "相似文物超过 5 个": variant(HIT, similar=[SIMILAR] * 6),
    "相似文物缺馆藏链接": with_source(url=None),
    "相似文物缺许可": with_source(license=None),
    "相似文物链接不是 https": with_source(url="http://example.com/1"),
    "缩略图路径跳出目录": variant(
        HIT, similar=[{**SIMILAR, "image": "/files/../x.jpg"}]
    ),
    "相似度小于 0": variant(HIT, similar=[{**SIMILAR, "score": -0.1}]),
    "年代计数为 0": variant(HIT, period_distribution=[{"label": "明", "count": 0}]),
    "构图类型未知": variant(HIT, composition="spiral"),
    "编号前缀不对": variant(HIT, id="an_123"),
    "缺模型信息": {k: v for k, v in HIT.items() if k != "model"},
    "调用时间格式不对": variant(HIT, model={"name": "m", "at": "昨天"}),
}


@pytest.mark.parametrize("name", VALID)
def test_valid(name):
    errors = [e.message for e in VALIDATOR.iter_errors(VALID[name])]
    assert errors == []


@pytest.mark.parametrize("name", INVALID)
def test_invalid(name):
    assert not VALIDATOR.is_valid(INVALID[name])
