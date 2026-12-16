"""图片解码：16 位图按位深换算，透明通道铺白底（C 在 #15 的复核）。"""

import cv2
import numpy as np
import pytest

from app.vision.imageio import decode


def _png(img: np.ndarray) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


CASES = {
    "16 位 BGRA 不透明灰": ((32768, 32768, 32768, 65535), np.uint16, 128),
    "16 位 BGRA 半透明黑": ((0, 0, 0, 32768), np.uint16, 128),
    "16 位 BGR 灰": ((32768, 32768, 32768), np.uint16, 128),
    "16 位灰度": ((32768,), np.uint16, 128),
    "8 位 BGRA 半透明黑": ((0, 0, 0, 128), np.uint8, 127),
}


@pytest.mark.parametrize("name", CASES)
def test_bit_depth_and_alpha(name):
    px, dtype, expected = CASES[name]
    img = np.full((100, 100, len(px)), px, dtype)
    if len(px) == 1:
        img = img[:, :, 0]
    out = decode(_png(img))
    assert out.dtype == np.uint8 and out.shape == (100, 100, 3)
    assert np.all(np.abs(out.astype(int) - expected) <= 1), out[50, 50]


def test_16bit_matches_8bit_counterpart():
    rng = np.random.default_rng(1)
    rgb8 = rng.integers(0, 256, (64, 80, 3), dtype=np.uint8)
    alpha8 = rng.integers(0, 256, (64, 80, 1), dtype=np.uint8)
    bgra8 = np.concatenate([rgb8, alpha8], axis=2)
    bgra16 = bgra8.astype(np.uint16) * 257  # 8 位值精确映射到 16 位
    for a8, a16 in ((rgb8, rgb8.astype(np.uint16) * 257), (bgra8, bgra16)):
        out8 = decode(_png(a8)).astype(int)
        out16 = decode(_png(a16)).astype(int)
        assert np.abs(out8 - out16).max() <= 1


def test_8bit_bgr_is_unchanged():
    rng = np.random.default_rng(2)
    img = rng.integers(0, 256, (40, 50, 3), dtype=np.uint8)
    assert np.array_equal(decode(_png(img)), img)


def test_dark_16bit_is_not_stretched():
    img = np.full((50, 50, 3), 1000, np.uint16)  # 很暗，不应被拉到白
    out = decode(_png(img))
    assert out.max() <= 5
