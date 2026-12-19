"""从标准输入读取浏览器截取的二维码，输出原始内容供父进程比对。"""

import sys

import cv2
import numpy as np


def main():
    pixels = np.frombuffer(sys.stdin.buffer.read(), dtype=np.uint8)
    image = cv2.imdecode(pixels, cv2.IMREAD_GRAYSCALE)
    if image is None:
        return 1
    # 部分随机分享编号的码点容易被默认定位器漏检，交给另一种定位器复核。
    for detector in (cv2.QRCodeDetector, cv2.QRCodeDetectorAruco):
        value, _, _ = detector().detectAndDecode(image)
        if value:
            sys.stdout.buffer.write(value.encode("utf-8"))
            return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
