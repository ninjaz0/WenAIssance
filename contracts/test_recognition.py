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
NEAR = load("near-references.json")
SIMILAR = HIT["similar"][0]


def variant(base, **changes):
    sample = copy.deepcopy(base)
    sample.update(changes)
    return sample


def with_image(image):
    return variant(HIT, similar=[{**SIMILAR, "image": image}])


def with_at(at):
    return variant(HIT, model={**HIT["model"], "at": at})


def with_source(**changes):
    source = {**SIMILAR["source"], **changes}
    source = {k: v for k, v in source.items() if v is not None}
    return variant(HIT, similar=[{**SIMILAR, "source": source}])


VALID = {
    "示例：命中": HIT,
    "表外无参考": NONE,
    "表外有两个相近参考": NEAR,
    "表外有三个相近参考": variant(
        NEAR, motifs=[*NEAR["motifs"], {**HIT["motifs"][0], "confidence": 0.05}]
    ),
    "多余字段": variant(HIT, extra=1),
    "已核验知识卡": variant(HIT, kb_cards=["dragon"]),
    "本地缩略图": variant(
        HIT, similar=[{**SIMILAR, "image": "/files/refs/met-67953.jpg"}]
    ),
    "缩略图地址含 URL 允许的各类符号": with_image(
        "https://a.example/p_1-2~3/x.jpg?q=%E9%BE%99&b=[1]@!$'()*+,;=:#f"
    ),
}

INVALID = {
    "母题超过 3 个": variant(HIT, motifs=HIT["motifs"] * 2),
    "置信度大于 1": variant(HIT, motifs=[{**HIT["motifs"][0], "confidence": 1.2}]),
    "在 24 类之内却没有母题": variant(HIT, motifs=[]),
    "表外结果带知识卡": variant(NONE, kb_cards=["dragon"]),
    "相近参考当作知识卡": variant(NEAR, kb_cards=[NEAR["motifs"][0]["kb"]]),
    "表内相近参考超过 3 个": variant(NEAR, motifs=NEAR["motifs"] * 2),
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
    # 以下边界在 Ajv 和 Python 两端须一致，对照 recognition.test.ts
    "缩略图地址含 U+0005": with_image("https://a\u0005b.jpg"),
    "缩略图地址含退格": with_image("https://a\bb.jpg"),
    "缩略图地址含 U+0085": with_image("https://a\u0085b.jpg"),
    "缩略图地址含 U+FEFF": with_image("https://a\ufeffb.jpg"),
    "缩略图地址含 U+00A0": with_image("https://a\u00a0b.jpg"),
    "缩略图地址含全角空格": with_image("https://a\u3000b.jpg"),
    "缩略图地址含空格": with_image("https://a b.jpg"),
    "缩略图地址含反斜杠": with_image("https://a\\b.jpg"),
    "缩略图地址含未编码中文": with_image("https://a.example/龙.jpg"),
    "缩略图地址末尾换行": with_image("https://a.example/b.jpg\n"),
    "缩略图地址只有协议头": with_image("https://"),
    "馆藏链接末尾换行": with_source(url="https://x.org/1\n"),
    "馆藏链接末尾空格": with_source(url="https://x.org/1 "),
    "馆藏链接含 U+FEFF": with_source(url="https://x.org/\ufeff1"),
    "调用时间带时区偏移": with_at("2026-12-15T08:00:00+08:00"),
    "调用时间末尾换行": with_at("2026-12-15T08:00:00Z\n"),
    "调用时间小写 z": with_at("2026-12-15T08:00:00z"),
}


@pytest.mark.parametrize("name", VALID)
def test_valid(name):
    errors = [e.message for e in VALIDATOR.iter_errors(VALID[name])]
    assert errors == []


@pytest.mark.parametrize("name", INVALID)
def test_invalid(name):
    assert not VALIDATOR.is_valid(INVALID[name])
