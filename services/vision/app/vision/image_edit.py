"""在解纹单元的整数像素环面上恢复对称；不在工作图上旋转整张照片。"""

from pathlib import Path

import cv2
import numpy as np

from .cell import cell_shear, normalize

# 一个矩形花回内的操作数，依次为保向（含平移）、水平或垂直镜像、
# 水平或垂直滑移、对角反射。只核对群阶会把 pm 和 pg 等混为一谈。
SIGNATURES = {
    "p1": (1, 0, 0, 0),
    "p2": (2, 0, 0, 0),
    "pm": (1, 1, 0, 0),
    "pg": (1, 0, 1, 0),
    "cm": (2, 1, 1, 0),
    "pmm": (2, 2, 0, 0),
    "pmg": (2, 1, 1, 0),
    "pgg": (2, 0, 2, 0),
    "cmm": (4, 2, 2, 0),
    "p4": (4, 0, 0, 0),
    "p4m": (4, 2, 0, 2),
    "p4g": (4, 0, 2, 2),
}
IDENTITY = np.eye(2, dtype=int)
R4 = np.array([[0, -1], [1, 0]])


def has_face(tile: np.ndarray) -> bool:
    """发送前在本地筛查明显正脸。仅用 OpenCV 自带分类器，不保存检测信息。"""
    # 默认级联会把精选图 39928 的卷曲纹样判为正脸。
    path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_alt2.xml"
    detector = cv2.CascadeClassifier(str(path))
    gray = cv2.cvtColor(tile, cv2.COLOR_BGR2GRAY)
    if max(gray.shape) > 640:
        scale = 640 / max(gray.shape)
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    faces = detector.detectMultiScale(gray, minNeighbors=6, minSize=(30, 30))
    return len(faces) > 0


def _operation(op, origin, inverse, size):
    """工作图 → 花回。轴方向只乘线性部分，点要先减去带亚像素偏移的原点。"""
    kind = op["type"]
    if kind in ("rot2", "rot4"):
        linear = -IDENTITY if kind == "rot2" else R4
        point = op["center"]
        step = 0
    elif kind in ("mirror", "glide"):
        point = op["axis"]["point"]
        direction = inverse @ op["axis"]["dir"]
        norm = np.linalg.norm(direction)
        if norm < 1e-8:
            raise ValueError("没有可靠的对称轴方向")
        unit = direction / norm
        # 方向在契约里只保留两位小数。只有水平、垂直和方格对角线能置换像素。
        reflection = 2 * np.outer(unit, unit) - IDENTITY
        linear = np.rint(reflection).astype(int)
        if not np.allclose(linear, reflection, atol=0.025):
            raise ValueError("这条对称轴无法在像素网格上精确反射")
        step = np.zeros(2, dtype=int)
        if kind == "glide":
            along = np.abs(unit) > 0.5
            if np.any(size[along] % 2):
                raise ValueError("滑移方向的半周期不是整数像素")
            # 沿轴平移半个周期，正负方向在周期边界上等价。
            step[along] = size[along] // 2
    else:
        raise ValueError("三次和六次旋转无法精确置换矩形网格像素")
    if linear[0, 1] and size[0] != size[1]:
        raise ValueError("四次旋转或对角镜像需要正方形花回")
    local = inverse @ (point - origin)
    # 探测器用整数像素作采样点。量化仿射平移，不把半像素中心提前取整。
    return linear, np.rint((IDENTITY - linear) @ local).astype(int) + step


def _signature(elements, centered):
    counts = [0, 0, 0, 0]
    for matrix in elements:
        linear = matrix[:, :2]
        if np.linalg.det(linear) > 0:
            counts[0] += 1
        elif linear[0, 1]:
            counts[3] += 1
        else:
            along = 0 if linear[0, 0] == 1 else 1
            counts[2 if matrix[along, 2] else 1] += 1
    # 除带心半格外，同一线性操作不得生成额外的短周期平移。
    distinct = {tuple(m[:, :2].flat) for m in elements}
    if len(distinct) * (2 if centered else 1) != len(elements):
        raise ValueError("检测到额外的短周期，请切换晶格候选")
    return tuple(counts)


def _matches_basis(basis, size, lattice):
    """保留未剪切的旧单元。新版只接受能从该候选复算出来的行错位。"""
    if np.allclose(basis.T @ basis, IDENTITY, atol=0.005):
        return True
    if "a" not in lattice or "b" not in lattice:
        return False
    rc = normalize(np.asarray(lattice["a"], float), np.asarray(lattice["b"], float))
    if (
        not rc.exact
        or rc.kind != lattice["kind"]
        or not np.allclose([rc.u[0], rc.v[1]], size, atol=0.55)
    ):
        return False
    # 只在验证定位时消去剪切。映射操作的点和方向仍使用完整的逆矩阵。
    rect = basis.copy()
    rect[:, 1] -= cell_shear(rc) * basis[:, 0]
    return np.allclose(rect.T @ rect, IDENTITY, atol=0.005)


def pixel_group(record: dict) -> list[np.ndarray]:
    """由检测到的操作生成闭包。相差整周期的重复轴、中心只参与一次。"""
    cell, symmetry = record["cell"], record["symmetry"]
    if record["composition"] != "wallpaper" or not cell:
        raise ValueError("需要先解出四方连续的循环单元")
    group = symmetry and symmetry["group"]
    if not group:
        raise ValueError("未判定对称群，请切换晶格候选或重新框选")
    lattice = record["lattices"][record["chosen"]]
    kind = lattice["kind"]
    if group not in SIGNATURES or kind in ("hex", "oblique"):
        raise ValueError("暂不支持六角格、斜格或三次、六次旋转群的精确对称")
    centered = kind == "centered"
    if centered != (group in ("cm", "cmm")):
        raise ValueError("暂不支持这种带心晶格与对称群的组合")
    size = np.array([cell["width"], cell["height"]])
    if centered and np.any(size % 2):
        raise ValueError("带心花回的宽和高都需要是偶数像素")
    if not cell.get("quad"):
        raise ValueError("缺少花回定位，请重新解纹")
    origin, right, corner, bottom = np.asarray(cell["quad"], float)
    basis = np.column_stack((right - origin, bottom - origin)) / size
    if not np.allclose(
        right + bottom - origin, corner, atol=0.03
    ) or not _matches_basis(basis, size, lattice):
        raise ValueError("花回定位失真，请重新解纹")
    inverse = np.linalg.inv(basis)
    generators = [_operation(op, origin, inverse, size) for op in symmetry["ops"]]
    if centered:
        generators.append((IDENTITY, size // 2))
    # 只允许有限个像素置换。独立检测的中心和轴取整后有时互相矛盾，
    # 这时继续闭包会把花纹平均成一片，必须在调用模型之前拒绝。
    elements = [np.column_stack((IDENTITY, [0, 0]))]
    for current in elements:
        for linear, shift in generators:
            composed = linear @ current
            composed[:, 2] = (composed[:, 2] + shift) % size
            if not any(np.array_equal(composed, old) for old in elements):
                elements.append(composed)
                if len(elements) > sum(SIGNATURES[group]):
                    raise ValueError("对称中心或轴取整后不相容，请切换候选")
    if _signature(elements, centered) != SIGNATURES[group]:
        raise ValueError("检测到的操作不足以恢复完整对称群")
    return elements


def average(image: np.ndarray, size: tuple[int, int], elements: list[np.ndarray]):
    """先恢复花回尺寸，再对每个轨道取均值；整数累加只舍入一次。"""
    tile = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    total = np.zeros_like(tile, dtype=np.uint16)
    for matrix in elements:
        total += cv2.warpAffine(
            tile,
            matrix.astype(float),
            size,
            flags=cv2.INTER_NEAREST,
            borderMode=cv2.BORDER_WRAP,
        )
    return ((total + len(elements) // 2) // len(elements)).astype(np.uint8)
