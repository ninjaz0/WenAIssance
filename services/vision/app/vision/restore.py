"""F11 结构复原。只从当前候选的工作图取样，不复用未排除破损的循环单元。"""

from collections import deque

import numpy as np

from . import symmetry
from .analyze import tile_mapper, used_background
from .background import background_mask
from .cell import (
    RectCell,
    cell_shear,
    fits,
    normalize,
    rotate,
    rotation_affine,
    stack_cell,
)


def _contradicts_centering(cell: np.ndarray, counts: np.ndarray) -> bool:
    """滑移有时被当成带心格。只在两端都有实物时复核半格平移。"""
    shift = tuple(side // 2 for side in counts.shape)
    known = counts > 0
    paired = known & np.roll(known, shift, axis=(0, 1))
    if paired.sum() < 16:
        return False
    first = cell[paired].astype(np.float32)
    second = np.roll(cell, shift, axis=(0, 1))[paired].astype(np.float32)
    first -= first.mean(axis=0)
    second -= second.mean(axis=0)
    scale = np.linalg.norm(first) * np.linalg.norm(second)
    return scale > 0 and (first * second).sum() < symmetry.THRESHOLD * scale


def _generators(record: dict, rc: RectCell, shape: tuple[int, int]):
    """把解纹时记录在工作图上的中心和轴换回叠加单元坐标。"""
    sym = record["symmetry"]
    if not sym or sym["group"] in (None, "p1"):
        return
    quad = record["cell"].get("quad")
    origin = quad[0] if quad else tile_mapper(rc, shape)((0, 0), False)
    # 撤销 tile_mapper 把单元坐标送到工作图时的旋转和逐行剪切，轴方向同理。
    inverse = (
        np.array([[1.0, -cell_shear(rc)], [0.0, 1.0]])
        @ rotation_affine(shape, rc.angle_deg)[0][:, :2]
    )
    basis = symmetry.lattice_basis(
        record["cell"]["width"], record["cell"]["height"], rc.kind
    )
    for op in sorted(sym["ops"], key=lambda item: -item["score"]):
        kind = op["type"]
        if kind.startswith("rot"):
            point = op["center"]
            linear = symmetry.rotation(symmetry.ROT[int(kind[-1])])
        else:
            axis = op["axis"]
            point = axis["point"]
            direction = inverse @ axis["dir"]
            # 轴方向在解纹契约里只保留两位小数，先吸附到判别器检验过的方向。
            angle = np.degrees(np.arctan2(direction[1], direction[0]))
            deg = min(symmetry.AXES, key=lambda a: abs((a - angle + 90) % 180 - 90))
            linear = symmetry.reflection(deg)
        center = inverse @ (np.asarray(point) - origin)
        offset = center - linear @ center
        if kind == "glide":
            # 滑移量为平行于该轴的最短晶格向量的一半。
            along = symmetry.rotation(deg)[:, 0]
            points = symmetry.lattice_points(basis, 4)
            lengths = points @ along
            tol = 0.02 * np.linalg.norm(basis, axis=0).min()
            parallel = np.abs(points @ [-along[1], along[0]]) < tol
            positive = lengths[parallel & (lengths > tol)]
            if not positive.size:
                continue
            offset += along * positive.min() / 2
        yield linear, offset


def _equivalents(record: dict, rc: RectCell, shape: tuple[int, int]):
    """模去原胞平移后，同一个线性变换只保留一个代表，组合得到整个点群。"""
    group = {}
    todo = deque([(np.eye(2), np.zeros(2))])
    generators = list(_generators(record, rc, shape))
    while todo:
        linear, shift = todo.popleft()
        key = tuple(linear.round(6).flat)
        if key in group:
            continue
        group[key] = (linear, shift)
        for other, offset in generators:
            todo.append((other @ linear, other @ shift + offset))

    # 带心和六角格的矩形花回包含两个原胞。另一半是真正不同的实物位置。
    ops = list(group.values())
    if rc.kind in ("centered", "hex"):
        half = np.array([record["cell"]["width"], record["cell"]["height"]]) / 2
        ops += [(linear, shift + half) for linear, shift in group.values()]
    return ops


def pool(
    cell: np.ndarray, counts: np.ndarray, ops: list
) -> tuple[np.ndarray, np.ndarray]:
    """合并等价位置的平移证据，按观测数加权各处的中位色。分块限制内存。"""
    if len(ops) == 1 or not counts.any():
        return cell, counts
    h, w = counts.shape
    colors = cell.reshape(-1, 3)
    restored = np.zeros_like(colors)
    evidence = np.zeros(counts.size, np.int32)
    for start in range(0, counts.size, 16384):
        batch = slice(start, min(start + 16384, counts.size))
        y, x = np.divmod(np.arange(start, batch.stop), w)
        indices = np.empty((len(ops), len(x)), np.int32)
        for row, (matrix, offset) in zip(indices, ops, strict=True):
            u, v = matrix @ np.array([x, y]) + offset[:, None]
            row[:] = (np.rint(v) % h) * w + (np.rint(u) % w)
        # 轴上、旋转中心和取整重合处也只能计一次。只读原始证据，不能递归补证。
        indices.sort(axis=0)
        weights = counts.ravel()[indices]
        weights[1:][indices[1:] == indices[:-1]] = 0
        total = weights.sum(axis=0)
        evidence[batch] = total
        sums = np.einsum("ijk,ij->jk", colors[indices], weights, dtype=np.int64)
        restored[batch] = np.rint(sums / np.maximum(total[:, None], 1))
    return restored.reshape(cell.shape), evidence.reshape(counts.shape)


def restore(record: dict, work: np.ndarray, damage: np.ndarray):
    lattice = record["lattices"][record["chosen"]]
    rc = normalize(
        np.array(lattice["a"], float), np.array(lattice["b"], float), work.shape[:2]
    )
    if not fits(work.shape[:2], rc):
        raise ValueError("候选花回超出工作图")
    w, h = record["cell"]["width"], record["cell"]["height"]
    # 候选基向量存档时取了两位小数，恰逢半像素时保留解纹的取整方向。
    for axis, i, size in ((rc.u, 0, w), (rc.v, 1, h)):
        if round(axis[i]) != size:
            if abs(axis[i] - size) > 0.55:
                raise ValueError("候选花回尺寸与解纹记录不符")
            axis[i] = size + np.sign(axis[i] - size) * 0.499
    if used_background(record):
        found = background_mask(work)
        if found is not None:
            damage = damage | (found[0] == 0)
    if damage.all():
        return np.zeros((h, w, 3), np.uint8), np.zeros((h, w), np.int32)
    masked = work.copy()
    masked[damage] = 0
    img, valid = rotate(masked, (~damage).astype(np.uint8), rc.angle_deg)
    stacked = stack_cell(img, valid, rc, fragments=True)
    if rc.kind in ("centered", "hex") and _contradicts_centering(
        stacked["cell"], stacked["evidence"]
    ):
        rc.kind = "rect"
    ops = _equivalents(record, rc, damage.shape)
    return pool(stacked["cell"], stacked["evidence"], ops)
