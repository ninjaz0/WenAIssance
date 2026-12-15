import type {
  WallpaperGroup,
  FriezeGroup,
  RosetteGroup,
  CellSpec,
  Point,
} from "../types.ts";
import {
  identity as I,
  scale,
  rotate,
  multiply,
  compose,
  apply,
} from "./matrix.ts";
import type { Matrix } from "./matrix.ts";

export type WallpaperGroupSpec = {
  ops: Matrix[];
  centered: "implicit" | "optional" | "forbidden";
  ratio?: number;
};
const B = scale(-1),
  V = scale(-1, 1),
  H = scale(1, -1);
const G: Matrix = [-1, 0, 0, 1, 0.5, 0.5];
function cyclic(generator: Matrix, n: number, mirror?: Matrix) {
  const ops = [I];
  for (let i = 1; i < n; i++) ops.push(multiply(generator, ops[i - 1]));
  return mirror ? ops.concat(ops.map((op) => multiply(op, mirror))) : ops;
}
function rectangular(
  ops: Matrix[],
  centered: WallpaperGroupSpec["centered"] = "forbidden",
): WallpaperGroupSpec {
  return { ops, centered };
}
function square(mirror?: Matrix): WallpaperGroupSpec {
  return { ...rectangular(cyclic([0, 1, -1, 0, 0, 0], 4, mirror)), ratio: 1 };
}
function hex(n: 3 | 6, mirror?: Matrix): WallpaperGroupSpec {
  const basis: Matrix = [1, 0, 1, 2, 0, 0],
    back: Matrix = [1, 0, -0.5, 0.5, 0, 0];
  const R: Matrix = [1, 1, -1, 0, 0, 0];
  const ops = cyclic(n === 3 ? multiply(R, R) : R, n, mirror).map((op) =>
    compose(back, op, basis),
  );
  return { ops, ratio: Math.sqrt(3), centered: "implicit" };
}
const M: Matrix = [0, -1, -1, 0, 0, 0],
  N: Matrix = [0, 1, 1, 0, 0, 0];
export const groups: Record<WallpaperGroup, WallpaperGroupSpec> = {
  p1: rectangular([I], "optional"),
  p2: rectangular([I, B], "optional"),
  pm: rectangular([I, V]),
  pg: rectangular([I, [-1, 0, 0, 1, 0, 0.5]]),
  cm: rectangular([I, V], "implicit"),
  pmm: rectangular([I, B, V, H]),
  pmg: rectangular([I, B, [-1, 0, 0, 1, 0.5, 0], [1, 0, 0, -1, 0.5, 0]]),
  pgg: rectangular([I, B, G, [1, 0, 0, -1, 0.5, 0.5]]),
  cmm: rectangular([I, B, V, H], "implicit"),
  p4: square(),
  p4m: square(V),
  p4g: square(G),
  p3: hex(3),
  p3m1: hex(3, M),
  p31m: hex(3, N),
  p6: hex(6),
  p6m: hex(6, M),
};
const flip: Matrix = [1, 0, 0, -1, 0, 1],
  glide: Matrix = [1, 0, 0, -1, 0.5, 1],
  half: Matrix = [-1, 0, 0, -1, 0, 1];
export const friezeGroups: Record<FriezeGroup, Matrix[]> = {
  p1: [I],
  p11g: [I, glide],
  p1m1: [I, V],
  p11m: [I, flip],
  p2: [I, half],
  p2mg: [I, V, glide, [-1, 0, 0, -1, 0.5, 1]],
  p2mm: [I, V, flip, half],
};
export function parseRosetteGroup(group: RosetteGroup) {
  const n = Number(group.slice(1));
  if (!/^[CD][1-9]\d*$/.test(group) || !Number.isSafeInteger(n))
    throw new Error("团花群应为 C 或 D 加正整数");
  return { n, dihedral: group.startsWith("D") };
}
export function rosetteOps(group: RosetteGroup): Matrix[] {
  const { n, dihedral } = parseRosetteGroup(group);
  const ops = Array.from({ length: n }, (_, k) =>
    rotate((2 * Math.PI * k) / n),
  );
  return dihedral ? ops.concat(ops.map((op) => multiply(op, V))) : ops;
}

function unit(x: number) {
  const u = x - Math.floor(x);
  return u < 1e-12 || 1 - u < 1e-12 ? 0 : u;
}
export function equivalents(
  group: WallpaperGroup,
  cell: CellSpec,
  point: Point,
): Point[] {
  const { w, h } = cell;
  const spec = groups[group];
  const result: Point[] = [];
  for (const op of spec.ops) {
    const [x, y] = apply(op, [point[0] / w, point[1] / h]);
    for (const offset of spec.centered === "implicit" || cell.centered
      ? [0, 0.5]
      : [0]) {
      const u = unit(x + offset) * w,
        v = unit(y + offset) * h;
      if (
        !result.some(
          ([a, b]) =>
            Math.abs(a - u) < w * 1e-10 && Math.abs(b - v) < h * 1e-10,
        )
      )
        result.push([u, v]);
    }
  }
  return result;
}
