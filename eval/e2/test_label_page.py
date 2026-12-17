"""在 jsdom 中操作实际生成的标注页，不需要服务器或真实标注。"""

import subprocess
from pathlib import Path

from eval.e2 import label


def test_export_keeps_authors(tmp_path):
    items = [
        {"id": key, "title": key, "url": "", "work": [400, 300], "img": ""}
        for key in ("one", "two", "three")
    ]
    preload = [
        {
            "id": "one",
            "status": "ok",
            "annotator": "甲",
            "labeled_at": "original",
            "points": [[25, 35], [95, 35], [25, 105]],
            "span": [1, 1],
            "note": "",
            "color_varies": False,
        }
    ]
    page = tmp_path / "index.html"
    page.write_text(label.render("f2", items, preload), encoding="utf-8")
    subprocess.run(
        ["node", Path(__file__).with_name("label-page-check.mjs"), page],
        check=True,
    )
