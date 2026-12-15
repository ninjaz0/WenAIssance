"""返回按文件名排序且符合契约的知识条目。"""

from fastapi import APIRouter
from ruamel.yaml import YAML

from .designs import ROOT, error, validator

router = APIRouter()


@router.get("/api/kb")
def knowledge_base():
    # 使用 JSON 兼容标量，核验日期统一作为字符串。
    yaml = YAML(typ="safe", pure=True)
    yaml.constructor.yaml_constructors = dict(yaml.constructor.yaml_constructors)
    yaml.constructor.yaml_constructors["tag:yaml.org,2002:timestamp"] = (
        yaml.constructor.yaml_constructors["tag:yaml.org,2002:str"]
    )
    entries = []
    seen = set()
    for path in sorted((ROOT / "data/kb").glob("*.yaml")):
        item = yaml.load(path.read_text("utf-8"))
        if not validator("kb-entry").is_valid(item) or item["id"] in seen:
            return error(500, "KB_INVALID", "知识条目未通过校验")
        seen.add(item["id"])
        if item["verified"]["status"] != "verified":
            item["meaning"] = ""
        entries.append(item)
    return entries
