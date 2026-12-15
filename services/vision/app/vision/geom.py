"""二维向量小工具。numpy 2 起 np.cross 不再支持二维向量。"""


def cross(a, b) -> float:
    return float(a[0] * b[1] - a[1] * b[0])
