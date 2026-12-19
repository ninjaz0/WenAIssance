"""主服务到识纹算力机的单向请求。只发送工作图和需要排除的馆藏编号。"""

import json
import re
from datetime import UTC, datetime

import cv2
import httpx

from .contracts import contract_errors
from .errors import ApiError
from .settings import Settings
from ..vision import recognition


def valid_token(token):
    return token and token.isascii() and token.isprintable() and " " not in token


def endpoint(settings: Settings) -> httpx.URL:
    try:
        url = httpx.URL(settings.recognize_upstream or "")
    except httpx.InvalidURL:
        url = httpx.URL("")
    local = url.host in {"127.0.0.1", "::1", "localhost"}
    if (
        not url.host
        or url.userinfo
        or url.query
        or url.fragment
        or not (url.scheme == "https" or (local and url.scheme == "http"))
        or not valid_token(settings.recognize_token)
    ):
        raise ApiError(503, "recognize_config", "请检查识纹服务地址和令牌")
    return url.copy_with(path=url.path.rstrip("/") + "/api/recognize")


def _local_result(data, params):
    """校验相似度和编号，丢弃远端卡片、链接、自由文本与未知字段。"""
    if contract_errors("recognition", data):
        raise ValueError
    motifs = []
    seen = set()
    for m in data["motifs"]:
        key = m["kb"]
        name = params["options"][key]["name"]
        if key in seen or m["name"] != name or not 0 <= m["confidence"] <= 1:
            raise ValueError
        seen.add(key)
        motifs.append({"kb": key, "name": name, "confidence": m["confidence"]})
    motifs.sort(key=lambda m: m["confidence"], reverse=True)
    outside = data["out_of_taxonomy"]
    if not outside and not motifs:
        raise ValueError
    records = {r["id"]: r for r in recognition.embed.load_manifest()}
    similar = []
    skip = set(params["exclude"])
    for hit in data["similar"]:
        key = hit["source"]["id"]
        if key in skip or not 0 <= hit["score"] <= 1:
            raise ValueError
        skip.add(key)
        similar.append(recognition.reference(records[key], hit["score"]))
    similar.sort(key=lambda hit: hit["score"], reverse=True)
    return {
        "version": data["version"],
        "id": data["id"],
        "model": {k: data["model"][k] for k in ("name", "at")},
        "composition": data["composition"],
        "out_of_taxonomy": outside,
        "motifs": motifs,
        "rationale": recognition.visual_rationale(data["rationale"]),
        "similar": similar,
        "period_distribution": recognition.period_distribution(similar),
        "kb_cards": []
        if outside
        else [m["kb"] for m in motifs if m["kb"] in params["verified"]],
        "warnings": [],
    }


def forward(work, params, settings, budget):
    url = endpoint(settings)
    ok, buf = cv2.imencode(".png", work)
    if not ok:
        raise ApiError(422, "bad_image", "无法编码识纹工作图")
    headers = {
        "Authorization": f"Bearer {settings.recognize_token}",
        "Content-Type": "image/png",
    }
    for key in params["exclude"]:
        if re.fullmatch(r"met:[0-9]{1,12}", key):
            headers["X-Exclude-Source"] = key
    # 与工作台共用主服务的每日额度。缓存命中不进这里，连接未建立时退还。
    day = datetime.now(UTC).date().isoformat()
    if budget and not budget.reserve(day):
        raise ApiError(429, "budget_exhausted", "今天的模型调用额度已用完")
    try:
        with httpx.stream(
            "POST",
            url,
            content=buf.tobytes(),
            headers=headers,
            timeout=settings.recognize_timeout,
            follow_redirects=False,
            trust_env=False,
        ) as response:
            if response.status_code == 429:
                raise ApiError(429, "rate_limited", "识纹服务已达调用上限")
            if response.status_code != 200:
                raise ApiError(503, "recognize_unavailable", "识纹服务暂不可用")
            body = bytearray()
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > 1024 * 1024:
                    raise ValueError
        return _local_result(json.loads(body), params)
    except httpx.TimeoutException as exc:
        raise ApiError(503, "recognize_timeout", "识纹服务超时") from exc
    except httpx.HTTPError as exc:
        if budget and isinstance(exc, httpx.ConnectError):
            budget.refund(day)
        raise ApiError(503, "recognize_unavailable", "识纹服务暂不可用") from exc
    except (
        ValueError,
        TypeError,
        KeyError,
        OSError,
        OverflowError,
        RecursionError,
    ) as exc:
        raise ApiError(503, "bad_recognition", "识纹结果无法核实") from exc
