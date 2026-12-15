import type { Item, Layer, Wenpu } from "@wenaissance/contracts";
import limits from "../../../../../packages/wenpu/limits.json" with {
  type: "json",
};
import { symmetry } from "../../../../../packages/wenpu/src/index";
import type { Pattern } from "./editor";

const limit = limits.maxCellInstances;

// 与 S006 相同，一行错开的带饰并没有多出格点。大阶数团花不能先构造矩阵数组。
function multiplicity(layer: Pattern) {
  if (layer.type === "frieze") return symmetry.friezeGroups[layer.group].length;
  if (layer.type === "rosette") {
    const n = Number(layer.group.slice(1));
    return n * (layer.group[0] === "D" ? 2 : 1) * (layer.centered ? 2 : 1);
  }
  const group = symmetry.groups[layer.group];
  return (
    group.ops.length * (group.centered === "implicit" || layer.centered ? 2 : 1)
  );
}

// S006 不计跨界裁切。画布另外防止超大的母题或极小的单元产生海量裁切副本。
function footprint(w: Wenpu, item: Item, width: number, height: number) {
  const motif = w.motifs[item.motif];
  const aspect =
    motif?.kind === "raster"
      ? motif.px[1] / motif.px[0]
      : motif?.kind === "path"
        ? motif.viewBox[3] / motif.viewBox[2]
        : 1;
  const diameter = item.size * Math.hypot(1, aspect);
  return Math.max(1, diameter / width) * Math.max(1, diameter / height);
}

export function layerCost(w: Wenpu, layer: Layer) {
  if (layer.type === "fill") return { cell: 0, total: 0, cost: 0 };
  const [nx, ny] = layer.div ?? [1, 1];
  const copies = multiplicity(layer);
  const cell = layer.items.length ? copies * layer.items.length : 0;
  const total = cell * nx * ny;
  // 即使图层为空，渲染器也会建立群操作表。
  if (!layer.items.length || total > limit)
    return { cell, total, cost: Math.max(copies, total) };
  const units = layer.items.reduce(
    (n, item) => n + footprint(w, item, w.repeat.w / nx, w.repeat.h / ny),
    0,
  );
  return { cell, total, cost: Math.ceil(units * copies * nx * ny) };
}

export function complexity(w: Wenpu) {
  let cell = 0,
    total = 0,
    cost = 0;
  for (const layer of w.layers) {
    const size = layerCost(w, layer);
    cell = Math.max(cell, size.cell);
    total += size.total;
    cost += size.cost;
  }
  let warning: string | undefined;
  if (cell > limit)
    warning = `S006 · 单元内实例过多（${cell} 个，上限 ${limit} 个），请减少实例或降低群阶。`;
  else if (total > limit)
    warning = `单花回实例过多（${total} 个，上限 ${limit} 个），请减少等分或图层。`;
  else if (!Number.isSafeInteger(cost) || cost > limit)
    warning = "预计展开或裁切副本过多，请降低群阶、缩小实例或增大花回。";
  return { cell, total, cost, warning };
}

export class PreviewLimitError extends Error {}

// 仅为打开已有的超限文件提供源实例参考，不作为可提交的候选。
export function sampleLayer(w: Wenpu, layer: Layer): Wenpu | undefined {
  const reduced: Wenpu = {
    ...w,
    layers: [
      layer.type === "fill"
        ? layer
        : {
            type: "wallpaper",
            id: layer.id,
            group: "p1",
            items: layer.items.slice(0, 128),
            opacity: layer.opacity,
          },
    ],
  };
  return complexity(reduced).warning ? undefined : reduced;
}

// applyOps 只生成候选数据。任何矩阵展开、扫描和落盘都在预估通过后执行。
export function guard(next: Wenpu, current?: Wenpu) {
  const size = complexity(next);
  if (!size.warning) return;
  // 导入的超限设计允许逐步减小规模。
  if (current && size.cost <= complexity(current).cost) return;
  throw new PreviewLimitError(`${size.warning}本次调整未应用。`);
}
