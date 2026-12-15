"""契约校验与模型客户端。"""

import json

import httpx
import pytest

from app.core.contracts import (
    check_input,
    check_output,
    contract_errors,
    contract_names,
)
from app.core.errors import ApiError
from app.core.llm import LlmClient
from app.core.settings import ROOT, Settings

WENPU_FIXTURE = ROOT / "contracts" / "fixtures" / "wenpu" / "minimal-raster.json"


def test_contracts_loaded():
    assert {"wenpu", "diagnostic", "source"} <= set(contract_names())


def test_contract_fixture_passes():
    data = json.loads(WENPU_FIXTURE.read_text("utf-8"))
    samples = data if isinstance(data, list) else [data]
    for sample in samples:
        assert contract_errors("wenpu", sample) == []
        check_output("wenpu", sample)


def test_contract_rejects_garbage():
    assert contract_errors("wenpu", {"nope": 1})
    with pytest.raises(ApiError) as bad_in:
        check_input("wenpu", {"nope": 1})
    assert bad_in.value.status == 422
    with pytest.raises(ApiError) as bad_out:
        check_output("wenpu", {"nope": 1})
    assert bad_out.value.status == 500


def test_unknown_contract():
    with pytest.raises(KeyError):
        contract_errors("no-such-contract", {})


def _settings(tmp_path, **kw):
    base = dict(
        llm_base_url="https://llm.example/v1",
        llm_api_key="k",
        llm_vision_model="real-vision",
        llm_text_model="real-text",
        var_dir=tmp_path,
    )
    return Settings(**{**base, **kw})


def _transport(seen):
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "好"}}],
                "usage": {"total_tokens": 7},
            },
        )

    return httpx.MockTransport(handler)


def test_llm_maps_alias_and_logs(tmp_path):
    seen = []
    client = LlmClient(_settings(tmp_path), transport=_transport(seen))
    out = client.chat(
        {"model": "vision", "messages": [{"role": "user", "content": "hi"}]}
    )
    assert out["choices"][0]["message"]["content"] == "好"
    sent = json.loads(seen[0].content)
    assert sent["model"] == "real-vision"
    assert str(seen[0].url) == "https://llm.example/v1/chat/completions"
    assert seen[0].headers["authorization"] == "Bearer k"
    record = json.loads(client.log_path.read_text("utf-8").strip())
    assert record["alias"] == "vision" and record["usage"] == {"total_tokens": 7}
    assert client.calls_today() == 1


def test_llm_rejects_other_models(tmp_path):
    client = LlmClient(_settings(tmp_path), transport=_transport([]))
    with pytest.raises(ApiError) as err:
        client.chat({"model": "gpt-whatever", "messages": []})
    assert err.value.status == 422


def test_llm_not_configured(tmp_path):
    client = LlmClient(Settings(var_dir=tmp_path))
    with pytest.raises(ApiError) as err:
        client.chat({"model": "text", "messages": []})
    assert err.value.code == "llm_not_configured"


def test_llm_budget(tmp_path):
    client = LlmClient(_settings(tmp_path, daily_budget=1), transport=_transport([]))
    client.chat({"model": "text", "messages": []})
    with pytest.raises(ApiError) as err:
        client.chat({"model": "text", "messages": []})
    assert err.value.code == "budget_exhausted"
