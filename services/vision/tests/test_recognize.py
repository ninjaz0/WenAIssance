"""识纹接口。用可控的模型和检索结果验证边界，不请求外网。"""

import base64
import json

import cv2
import numpy as np
import pytest

from app import routers
from app.core.cache import HIT_WARNING
from app.core.contracts import contract_errors
from app.routers import recognize as route
from app.vision import recognition
from tests.synth import pattern


@pytest.fixture
def api(make_client, monkeypatch):
    client = make_client(
        routers=routers, llm_vision_model="test", llm_base_url="https://example.invalid"
    )
    client.calls = []
    client.entries = [
        {
            "name": "龙纹",
            "id": "dragon",
            "verified": {"status": "verified"},
            "definition": "用于测试",
            "citations": ["测试引文"],
        },
        {
            "name": "凤纹",
            "id": "phoenix",
            "verified": {"status": "draft"},
            "definition": "用于测试",
            "citations": ["测试引文"],
        },
    ]
    monkeypatch.setattr(route, "knowledge_base", lambda: client.entries)
    client.out = {
        "motifs": [
            {"kb": "phoenix", "confidence": 0.6},
            {"kb": "dragon", "confidence": 0.9, "name": "龙纹"},
        ],
        "composition": "wallpaper",
        "out_of_taxonomy": False,
        "rationale": "按行重复",
        "kb_cards": ["phoenix"],
        "similar": [],
    }

    def reply(payload):
        client.calls.append(payload)
        return {"choices": [{"message": {"content": json.dumps(client.out)}}]}

    monkeypatch.setattr(client.app.state.llm, "chat", reply)

    def retrieve(work, folder, version, exclude):
        return [
            {
                "source": {
                    "id": "met:1",
                    "title": "样例",
                    "url": "https://example.org/1",
                    "license": "CC0",
                    "period": "清",
                },
                "image": "https://example.org/1.jpg",
                "score": 0.8,
            }
        ]

    monkeypatch.setattr(recognition, "retrieve", retrieve)
    return client


@pytest.fixture
def photo():
    img = pattern((60, 0), (0, 50), size=(300, 240), seed=4)[0]
    return cv2.imencode(".png", img)[1].tobytes()


def post(api, photo, **form):
    return api.post(
        "/api/recognize", files={"file": ("example.png", photo, "image/png")}, data=form
    )


def test_only_returns_verified_matched_cards_and_real_sources(api, photo):
    roi = json.dumps(
        {"type": "rect", "points": [[15, 20], [215, 20], [215, 120], [15, 120]]}
    )
    res = post(api, photo, roi=roi)
    assert res.status_code == 200, res.text
    result = res.json()
    assert not contract_errors("recognition", result)
    assert result["kb_cards"] == ["dragon"]
    assert [m["name"] for m in result["motifs"]] == ["龙纹", "凤纹"]
    assert result["period_distribution"] == [{"label": "清", "count": 1}]
    assert result["similar"][0]["source"]["license"] == "CC0"
    assert result["model"]["at"].endswith("Z")
    payload = api.calls[0]
    assert payload["model"] == "vision"
    data = payload["messages"][1]["content"][1]["image_url"]["url"].split(",")[1]
    work = cv2.imdecode(
        np.frombuffer(base64.b64decode(data), np.uint8), cv2.IMREAD_COLOR
    )
    assert work.shape[:2] == (100, 200)
    hit = post(api, photo, roi=roi).json()
    assert hit["id"] == result["id"] and hit["warnings"] == [HIT_WARNING]
    assert hit["timing_ms"] < 1000 and len(api.calls) == 1
    api.entries[0]["verified"]["status"] = "draft"
    assert post(api, photo, roi=roi).json()["kb_cards"] == []
    assert len(api.calls) == 2
    assert post(api, photo).json()["id"] != result["id"]


@pytest.mark.parametrize("items", [[], [{"kb": "dragon", "confidence": 0.1}]])
def test_outside_taxonomy_has_no_cards(api, photo, items):
    api.out.update(motifs=items, out_of_taxonomy=True)
    result = post(api, photo).json()
    assert result["out_of_taxonomy"] and result["kb_cards"] == []


@pytest.mark.parametrize(
    "invalid",
    [
        {"motifs": []},
        {"composition": "other"},
        {"motifs": [{"kb": "absent", "confidence": 0.5}]},
        {"motifs": [{"kb": "dragon", "name": "兔子纹", "confidence": 0.9}]},
        {"motifs": [{"kb": "dragon", "name": "凤纹", "confidence": 0.9}]},
        {"motifs": [{"kb": "dragon", "confidence": True}]},
        {"motifs": [{"kb": "dragon", "confidence": 0.9}] * 2},
        {"motifs": [{"kb": "dragon", "confidence": float("nan")}]},
        {
            "motifs": [
                {"name": "兔子纹", "confidence": 0.95},
                {"kb": "dragon", "confidence": False},
            ]
        },
        {"out_of_taxonomy": "false"},
        {"rationale": ""},
    ],
)
def test_bad_model_output_is_not_cached(api, photo, invalid):
    valid = api.out.copy()
    api.out.update(invalid)
    res = post(api, photo)
    assert res.status_code == 502 and res.json()["error"]["code"] == "bad_recognition"
    api.out = valid
    assert post(api, photo).status_code == 200 and len(api.calls) == 2


def test_invalid_input_does_not_use_model(api, photo):
    assert post(api, b"").status_code == 422
    assert post(api, photo, roi="{}").status_code == 422
    assert post(api, photo, roi="[").status_code == 422
    assert not api.calls


def test_unconfigured_model_leaves_analysis_available(make_client, photo):
    client = make_client(routers=routers)
    assert post(client, photo).status_code == 503
    assert (
        client.post(
            "/api/analyze", files={"file": ("x.png", photo, "image/png")}
        ).status_code
        == 200
    )


@pytest.mark.parametrize("language", ["", "JSON", "json"])
def test_fenced_model_output(api, photo, monkeypatch, language):
    text = f"```{language}\n{json.dumps(api.out)}\n```"
    monkeypatch.setattr(
        api.app.state.llm,
        "chat",
        lambda _: {"choices": [{"message": {"content": text}}]},
    )
    assert post(api, photo).json()["kb_cards"] == ["dragon"]


def test_bad_snapshot_does_not_block_startup(make_client, photo):
    client = make_client(
        routers=routers, llm_vision_model="test", llm_base_url="https://example.invalid"
    )
    folder = client.app.state.settings.var_dir / "refs"
    folder.mkdir(parents=True, exist_ok=True)
    np.savez(
        folder / "vectors.npz", meta="[]", vectors=np.eye(1, recognition.embed.DIM)
    )
    with client:
        assert client.get("/api/health").status_code == 200
        assert (
            client.post(
                "/api/analyze", files={"file": ("x.png", photo, "image/png")}
            ).status_code
            == 200
        )
        response = post(client, photo)
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "index_invalid"


def test_unexpected_warmup_failure_does_not_stop_service(
    make_client, monkeypatch, caplog
):
    client = make_client(
        routers=routers, llm_vision_model="test", llm_base_url="https://example.invalid"
    )
    (client.app.state.settings.var_dir / "refs").mkdir(parents=True, exist_ok=True)

    def broken(*args):
        raise RuntimeError("unexpected warmup failure")

    monkeypatch.setattr(recognition, "collection", broken)
    with client:
        assert client.get("/api/health").status_code == 200
    assert "识纹预热未完成" in caplog.text


def test_inference_failure_is_unavailable(api, photo, monkeypatch):
    def broken(*args):
        raise RuntimeError("out of memory")

    monkeypatch.setattr(recognition, "retrieve", broken)
    response = post(api, photo)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "encoder_unavailable"
    assert not api.calls


def test_broken_kb_yaml_is_unavailable(make_client, photo, monkeypatch, tmp_path):
    from app.routers import kb

    folder = tmp_path / "data" / "kb"
    folder.mkdir(parents=True)
    (folder / "broken.yaml").write_text("id: [", encoding="utf-8")
    monkeypatch.setattr(kb, "ROOT", tmp_path)
    response = post(make_client(routers=routers), photo)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "kb_invalid"


def test_corrupt_index_does_not_call_model(api, photo, monkeypatch):
    def broken(*args):
        raise ValueError("bad vectors")

    monkeypatch.setattr(recognition, "retrieve", broken)
    response = post(api, photo)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "index_invalid"
    assert not api.calls


def test_reference_ids_and_licenses_come_from_manifest(tmp_path, monkeypatch):
    module = recognition.embed
    records = [
        {
            "id": f"met:{i}",
            "title": f"藏品{i}",
            "url": f"https://example.org/{i}",
            "image_url": f"https://example.org/{i}.jpg",
            "license": "CC0",
            "period": None,
        }
        for i in range(7)
    ]
    vectors = np.eye(len(records), module.DIM, dtype=np.float32)
    index = module.Index([r["id"] for r in records], vectors)
    monkeypatch.setattr(module.Index, "load", lambda folder: index)
    monkeypatch.setattr(module, "load_manifest", lambda: records)
    monkeypatch.setattr(recognition, "encoder", lambda: lambda batch: [vectors[0]])
    matches = recognition.retrieve(None, tmp_path, (), ["met:0"])
    assert len(matches) == 5
    for match in matches:
        src = match["source"]
        assert src["id"] != "met:0" and src["license"] == "CC0"
        assert src["url"] == match["image"].removesuffix(".jpg")
        assert "period" not in src


@pytest.mark.parametrize(
    "text, expected",
    [
        ("这是明代织物，寓意吉祥。", recognition.NO_EVIDENCE),
        ("未见左右对称。", recognition.NO_EVIDENCE),
        ("身体盘曲、明代、可见鳞片", "身体盘曲，可见鳞片。"),
        ("按行重复。象征富贵", "按行重复。"),
        ("按行重复，Ming dynasty", "按行重复。"),
    ],
)
def test_unverified_claims_never_reach_response_or_cache(api, photo, text, expected):
    api.out.update(motifs=[{"name": "凤纹", "confidence": 0.9}], rationale=text)
    first = post(api, photo).json()
    assert first["kb_cards"] == [] and first["motifs"][0]["name"] == "凤纹"
    assert first["rationale"] == expected
    folder = api.app.state.settings.var_dir / "cache" / "recognize"
    (path,) = folder.glob("*.json")
    saved = json.loads(path.read_text("utf-8"))
    assert saved["rationale"] == expected
    # 即使已有缓存中残留未受约束的旧文字，命中时也不能透传。
    saved["rationale"] = text
    path.write_text(json.dumps(saved), encoding="utf-8")
    hit = post(api, photo).json()
    assert hit["rationale"] == expected
    assert HIT_WARNING in hit["warnings"] and len(api.calls) == 1


def test_visible_features_survive_cache_and_are_deduplicated(api, photo):
    api.out["rationale"] = "身体盘曲、按行重复、身体盘曲"
    for _ in range(2):
        assert post(api, photo).json()["rationale"] == "身体盘曲，按行重复。"
    assert len(api.calls) == 1


def test_chinese_names_must_match_taxonomy(api, photo):
    api.out["motifs"] = [{"name": "龙纹", "confidence": 0.76}]
    response = post(api, photo).json()
    assert response["motifs"] == [{"kb": "dragon", "name": "龙纹", "confidence": 0.76}]
    assert response["kb_cards"] == ["dragon"]


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("dragon_score", [0.20, 0.95])
def test_unknown_primary_motif_cannot_unlock_a_verified_card(
    api, photo, reverse, dragon_score
):
    items = [
        {"name": "兔子纹", "confidence": 0.95},
        {"name": "龙纹", "confidence": dragon_score},
    ]
    api.out.update(
        motifs=items[::-1] if reverse else items,
        rationale="主体是兔子纹",
        out_of_taxonomy=False,
    )
    value = post(api, photo).json()
    assert (
        value["out_of_taxonomy"] and value["motifs"] == [] and value["kb_cards"] == []
    )
    assert "未匹配" in value["warnings"][0]
    second = post(api, photo).json()
    assert (
        second["out_of_taxonomy"]
        and second["motifs"] == []
        and second["kb_cards"] == []
    )
    assert HIT_WARNING in second["warnings"] and len(api.calls) == 1


def test_lower_ranked_unknown_does_not_hide_known_primary(api, photo):
    api.out["motifs"] = [
        {"name": "兔子纹", "confidence": 0.20},
        {"kb": "phoenix", "confidence": 0.60},
        {"kb": "dragon", "confidence": 0.95},
    ]
    value = post(api, photo).json()
    assert not value["out_of_taxonomy"]
    assert [item["kb"] for item in value["motifs"]] == ["dragon", "phoenix"]
    assert value["kb_cards"] == ["dragon"]


def test_only_known_cc0_images_are_saved_locally(tmp_path, photo):
    from app.core.storage import Storage

    folder = tmp_path / "refs"
    (folder / "images").mkdir(parents=True)
    (folder / "images" / "met-7-web-large.jpg").write_bytes(photo)
    source = "https://example.org/original.jpg"
    artifacts = [
        {"source": {"id": key, "license": license_name}, "image": source}
        for key, license_name in [
            ("met:7", "CC0"),
            ("met:7", "其他许可"),
            ("met:8", "CC0"),
            ("met:../7", "CC0"),
        ]
    ]
    storage = Storage(tmp_path / "files")
    recognition.local_previews(artifacts, folder, storage)
    assert artifacts[0]["image"] == "/files/refs/met-7.jpg"
    assert storage.path_for("refs/met-7.jpg").is_file()
    assert all(a["image"] == source for a in artifacts[1:])


def test_offline_copy_is_specific_to_picture_selection_and_verification(
    api, photo, make_client
):
    from app.core.cache import ResultCache, make_key

    source = {"id": "met:7", "title": "测试馆藏", "license": "CC0"}
    roi = {"type": "rect", "points": [[1, 1], [202, 1], [202, 122], [1, 122]]}
    form = {"source": json.dumps(source), "roi": json.dumps(roi)}
    result = post(api, photo, **form).json()
    offline = make_client(routers=routers)
    state = offline.app.state
    assert post(offline, photo, **form).status_code == 503
    params = route.cache_params(state.settings.var_dir / "refs", roi, source)
    key = make_key(photo, params, kind="recognize")
    ResultCache(state.settings.var_dir, "recognize", state.storage).put(key, result)
    hit = post(offline, photo, **form).json()
    assert hit["id"] == result["id"] and hit["warnings"] == [HIT_WARNING]
    assert post(offline, photo).status_code == 503
    assert post(offline, photo, roi=form["roi"]).status_code == 503
    assert post(offline, photo, source=form["source"]).status_code == 503
    assert post(offline, photo + b"other", **form).status_code == 503
    api.entries[0]["verified"]["status"] = "draft"
    assert post(offline, photo, **form).status_code == 503
