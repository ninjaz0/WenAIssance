"""C 的路由（routers/kb.py、routers/designs.py）随视觉服务一起加载，它们的依赖要在这里声明。

缺 ruamel.yaml 时整个服务起不来，缺 segno 时二维码回 503。
"""

import io


def test_ruamel_yaml_available():
    from ruamel.yaml import YAML

    data = YAML(typ="safe").load(io.StringIO("id: kb-1\ntags: [团龙, 云纹]\n"))
    assert data == {"id": "kb-1", "tags": ["团龙", "云纹"]}


def test_segno_available():
    import segno

    qr = segno.make("https://example.org/d/abc", error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="png", scale=2)
    assert buf.getvalue().startswith(b"\x89PNG")
