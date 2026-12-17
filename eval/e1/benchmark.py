"""E1 固定输入、离线评测和模型调用。只读取合成集，不接受用户图片。"""

import base64
import hashlib
import json
import tempfile
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from dev import ROOT, order_of
from synth import FRIEZES, GROUPS
from app.core.llm import parse_json_reply
from app.core.settings import Settings
from app.main import create_app

BASE = ROOT / "var" / "eval" / "e1" / "benchmark"
CONDITIONS = ("clean", "degraded")
OPTIONS = {
    "wallpaper": GROUPS,
    "frieze": FRIEZES,
    "rosette": [f"{family}{n}" for family in "CD" for n in range(2, 9)],
}
PROMPT = (
    "判断图案的构成和对称群，忽略成像噪声和边缘裁切。只输出 JSON，"
    '格式为 {"composition":"构成编号","group":"群名"}。'
    "wallpaper 是沿两个独立方向重复的四方连续，frieze 是仅沿一个方向重复的带饰，"
    "rosette 是以一点为中心的团花。p 表示原始格，c 表示带心格，"
    "数字表示旋转阶数，m 为镜像，g 为滑移反射；带饰的 p1m1 垂直镜像，p11m 水平镜像。"
    "Cn 只有 n 重旋转，Dn 还有镜像。无法判断的字段填 null。所有选项如下："
    + json.dumps(OPTIONS, ensure_ascii=False)
)


def degrade(png: bytes, key: str) -> bytes:
    rng = np.random.default_rng(int(hashlib.sha256(key.encode()).hexdigest()[:16], 16))
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
    h, w = img.shape[:2]
    # 绕水平或竖直轴转动 3 至 9 度，用针孔相机投影回原画幅。
    axis = np.zeros(3)
    axis[rng.integers(2)] = np.deg2rad(rng.uniform(3, 9) * rng.choice([-1, 1]))
    f = float(max(h, w))
    camera = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]])
    rotation = cv2.Rodrigues(axis)[0]
    rotation[:, 2] = [0, 0, 1]
    matrix = camera @ rotation @ np.linalg.inv(camera)
    img = cv2.warpPerspective(img, matrix, (w, h), borderMode=cv2.BORDER_REPLICATE)
    x1, y1, x2, y2 = rng.uniform(0.05, 0.12, 4)
    img = img[int(y1 * h) : int((1 - y2) * h), int(x1 * w) : int((1 - x2) * w)]
    img = cv2.GaussianBlur(img, (5, 5), rng.uniform(0.7, 1.4))
    img = np.clip(img.astype(float) + rng.normal(0, 5, img.shape), 0, 255).astype(
        np.uint8
    )
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 65])[1].tobytes()


def sample(key: str, condition: str) -> tuple[str, bytes]:
    png = (BASE / f"{key}.png").read_bytes()
    if condition == "clean":
        return "image/png", png
    return "image/jpeg", degrade(png, key)


def local(job: tuple[str, str]) -> dict:
    cv2.setNumThreads(1)
    mime, data = sample(*job)
    # 与真实接口走同一条路径。临时目录隔离缓存和工作图，不让整批图填满硬盘。
    with tempfile.TemporaryDirectory(dir=BASE) as folder:
        app = create_app(Settings(var_dir=Path(folder)))
        client = TestClient(app, raise_server_exceptions=False)
        response = client.post("/api/analyze", files={"file": ("sample", data, mime)})
        if response.status_code != 200:
            return {"error": response.status_code}
        result = response.json()
        return {
            "composition": result["composition"],
            "group": (result["symmetry"] or {}).get("group"),
            "order": order_of(result),
        }


def valid_answer(comp, group) -> bool:
    if comp is None:
        return group is None
    return (
        isinstance(comp, str)
        and comp in OPTIONS
        and (group is None or group in OPTIONS[comp])
    )


def predict(client, job: tuple[str, str]) -> dict:
    mime, data = sample(*job)
    url = f"data:{mime};base64," + base64.b64encode(data).decode("ascii")
    response = client.chat(
        {
            "model": "vision",
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": PROMPT},
                        {"type": "image_url", "image_url": {"url": url}},
                    ],
                }
            ],
        }
    )
    try:
        pred = parse_json_reply(response["choices"][0]["message"]["content"])
        comp, group = pred["composition"], pred["group"]
        if set(pred) != {"composition", "group"} or not valid_answer(comp, group):
            raise ValueError
    except (TypeError, KeyError, IndexError, AttributeError, ValueError):
        return {"error": "invalid_model_output"}
    return {"composition": comp, "group": group, "model": response.get("model")}
