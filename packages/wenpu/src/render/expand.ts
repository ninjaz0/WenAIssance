import type { Geometry } from "../generators/index.ts";
import { generators } from "../generators/index.ts";
import { friezeGroups, groups, rosetteOps } from "../symmetry/index.ts";
import type { Matrix } from "../symmetry/matrix.ts";
import {
  apply,
  compose,
  multiply,
  rotate,
  scale,
  translate,
} from "../symmetry/matrix.ts";
import type { Item, Motif, PatternLayer, Point, Wenpu } from "../types.ts";

export type Shape = Geometry & { colors: string[]; href?: string };
export function shapeResolver(w: Wenpu, palette: Map<string, string>) {
  const cache = new Map<string, Shape | undefined>();
  return (item: Item) => {
    if (!Object.hasOwn(w.motifs, item.motif)) return;
    const key = JSON.stringify([item.motif, item.fills]);
    if (!cache.has(key))
      cache.set(key, resolveShape(w.motifs[item.motif], item, palette));
    return cache.get(key);
  };
}

function resolveShape(
  motif: Motif,
  item: Item,
  palette: Map<string, string>,
): Shape | undefined {
  if (motif.kind === "raster")
    return {
      viewBox: [0, 0, ...motif.px],
      href: motif.href,
      colors: [],
      paths: [],
    };
  const geometry =
    motif.kind === "gen"
      ? generators.get(motif.gen)?.(motif.params)
      : {
          viewBox: motif.viewBox,
          paths: motif.paths.map(({ d }, fillIndex) => ({ d, fillIndex })),
        };
  if (!geometry || geometry.viewBox[2] <= 0 || geometry.viewBox[3] <= 0) return;
  const fills =
    motif.kind === "path"
      ? motif.paths.map((p) => p.fill)
      : motif.fills.slice();
  item.fills?.forEach((fill, i) => {
    fills[i] = fill;
  });
  const colors = geometry.paths.map(
    ({ fillIndex }) => palette.get(fills[fillIndex % fills.length]) ?? "none",
  );
  return { ...geometry, colors };
}

export function layout(layer: PatternLayer, repeat: Wenpu["repeat"]) {
  const [nx, ny] = layer.div ?? [1, 1];
  const w = repeat.w / nx,
    h = repeat.h / ny;
  const stagger = layer.type === "frieze" && layer.centered;
  const centered =
    layer.type !== "frieze" &&
    (layer.centered ||
      (layer.type === "wallpaper" &&
        groups[layer.group].centered === "implicit"));
  const ops =
    layer.type === "rosette"
      ? rosetteOps(layer.group).map((op) =>
          compose(translate(w / 2, h / 2), op, translate(-w / 2, -h / 2)),
        )
      : (layer.type === "wallpaper"
          ? groups[layer.group].ops
          : friezeGroups[layer.group]
        ).map((op) => compose(scale(w, h), op, scale(1 / w, 1 / h)));
  // 带心带饰的基本平移是 (w,0) 和 (w/2,h)，用两行组成矩形周期。
  const transforms =
    centered || stagger
      ? ops.concat(
          ops.map((op) => multiply(translate(w / 2, stagger ? h : h / 2), op)),
        )
      : ops;
  return {
    w,
    h,
    periodY: stagger ? 2 * h : h,
    transforms,
    count: ops.length * (centered ? 2 : 1),
  };
}
export type Layout = ReturnType<typeof layout>;
export function placement(item: Item, shape: Shape, cell: Layout) {
  const [x, y, width, height] = shape.viewBox;
  const s = item.size / width;
  return compose(
    translate(item.at[0] * cell.w, item.at[1] * cell.h),
    rotate(((item.rotate ?? 0) * Math.PI) / 180),
    scale(item.mirror ? -s : s, s),
    translate(-x - width / 2, -y - height / 2),
  );
}
export function corners(
  matrix: Matrix,
  [x, y, w, h]: Geometry["viewBox"],
): Point[] {
  return [
    apply(matrix, [x, y]),
    apply(matrix, [x + w, y]),
    apply(matrix, [x + w, y + h]),
    apply(matrix, [x, y + h]),
  ];
}
export function bounds(points: Point[]) {
  const x = points.map((p) => p[0]),
    y = points.map((p) => p[1]);
  return {
    left: Math.min(...x),
    right: Math.max(...x),
    top: Math.min(...y),
    bottom: Math.max(...y),
  };
}
export type Bounds = ReturnType<typeof bounds>;

// 平移后的外框与目标矩形有正面积交集，边界相切的格子无需绘制。
// 副本按中心 y 从小到大（同行按 x 从小到大）绘制，保证鱼鳞、扇形等带心叠瓦下排自然压住上排且四边无缝。
export function copies(
  cell: Layout,
  base: Matrix,
  shape: Shape,
  target: Bounds,
): Matrix[] {
  const { w, periodY: h } = cell;
  const center: Point = [
    shape.viewBox[0] + shape.viewBox[2] / 2,
    shape.viewBox[1] + shape.viewBox[3] / 2,
  ];
  const list: { m: Matrix; x: number; y: number }[] = [];
  for (const op of cell.transforms) {
    const matrix = multiply(op, base);
    const box = bounds(corners(matrix, shape.viewBox));
    const firstX = Math.floor((target.left - box.right) / w) + 1;
    const firstY = Math.floor((target.top - box.bottom) / h) + 1;
    const endX = Math.ceil((target.right - box.left) / w);
    const endY = Math.ceil((target.bottom - box.top) / h);
    for (let j = firstY; j < endY; j++) {
      for (let i = firstX; i < endX; i++) {
        const m = multiply(translate(i * w, j * h), matrix);
        const [x, y] = apply(m, center);
        list.push({ m, x, y });
      }
    }
  }
  list.sort((a, b) => (Math.abs(a.y - b.y) > 1e-9 ? a.y - b.y : a.x - b.x));
  return list.map((entry) => entry.m);
}
