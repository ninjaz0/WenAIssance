"""analysis 契约的不变量：候选、选中索引和循环单元一致，工作图与文件引用有界。"""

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
    next(s for s in SCHEMAS if s["$id"].endswith("/analysis.schema.json")),
    registry=REGISTRY,
    format_checker=FormatChecker(),
)


def load(name):
    path = ROOT / "fixtures" / "analysis" / name
    return json.loads(path.read_text("utf-8"))


LATTICE = load("met-69767.json")
EMPTY = load("no-lattice.json")


def variant(base, **changes):
    sample = copy.deepcopy(base)
    sample.update(changes)
    return sample


@pytest.mark.parametrize("count", [1, 2, 3])
def test_chosen_within_candidates(count):
    for chosen in range(count):
        sample = variant(LATTICE, lattices=LATTICE["lattices"][:count], chosen=chosen)
        assert VALIDATOR.is_valid(sample)


INVALID = {
    "没有候选却选了第 0 个": variant(EMPTY, chosen=0),
    "没有候选却给了单元": variant(EMPTY, cell=LATTICE["cell"]),
    "1 个候选却选第 2 个": variant(LATTICE, lattices=LATTICE["lattices"][:1], chosen=2),
    "2 个候选却选第 2 个": variant(LATTICE, lattices=LATTICE["lattices"][:2], chosen=2),
    "有候选却未选": variant(LATTICE, chosen=None),
    "有候选却缺单元": variant(LATTICE, cell=None),
    "工作图宽 1600": variant(LATTICE, image={**LATTICE["image"], "width": 1600}),
    "色值带末尾换行": variant(
        LATTICE,
        palette=[
            {**LATTICE["palette"][0], "hex": LATTICE["palette"][0]["hex"] + "\n"},
            *LATTICE["palette"][1:],
        ],
    ),
}
BAD_REFS = [
    "/files/../var/designs.sqlite3",
    "cells/../../x.png",
    "/files/..?v=1",
    "cells/..#v1",
    "/files/%2e%2e/a.png",
    "cells/part\n/../b.png",
    "cells/a.png\n",
    "/files/cells/a.png\n",
    "https://example.com/x.png",
]
for ref in BAD_REFS:
    INVALID[f"文件引用 {ref!r}"] = variant(
        LATTICE, cell={**LATTICE["cell"], "image": ref}
    )


@pytest.mark.parametrize("sample", INVALID.values(), ids=INVALID.keys())
def test_rejects_inconsistent(sample):
    assert not VALIDATOR.is_valid(sample)


@pytest.mark.parametrize("ref", ["/files/cells/an_x.png", "cells/a..b.png"])
def test_accepts_plain_file_refs(ref):
    assert VALIDATOR.is_valid(variant(LATTICE, cell={**LATTICE["cell"], "image": ref}))


def test_cell_quad_optional_four_points():
    """X 光高亮花回的四个角：可省略；给了就必须是 4 个 [x, y]。"""
    cell = LATTICE["cell"]
    no_quad = {k: v for k, v in cell.items() if k != "quad"}
    assert VALIDATOR.is_valid(variant(LATTICE, cell=no_quad))
    assert VALIDATOR.is_valid(LATTICE)
    for bad in (
        cell["quad"][:3],
        cell["quad"] + [[1, 1]],
        [[0, 0], [1, 0], [1, 1], [0]],
        [[0, 0], [1, 0], [1, 1], [0, "1"]],
    ):
        assert not VALIDATOR.is_valid(variant(LATTICE, cell={**cell, "quad": bad}))
