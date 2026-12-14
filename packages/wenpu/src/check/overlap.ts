import type { Point } from "../types.ts";
import type { Matrix } from "../symmetry/matrix.ts";
import type { Layout, Shape } from "../render/expand.ts";
import { corners, copies, bounds } from "../render/expand.ts";

function cross(a: Point, b: Point, p: Point) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}
function area(points: Point[]) {
  let twice = 0;
  for (let i = 2; i < points.length; i++)
    twice += cross(points[0], points[i - 1], points[i]);
  return Math.abs(twice) * 0.5;
}
// 沿外框四条边依次裁剪，镜像时内侧方向相反。
function intersection(a: Point[], b: Point[]) {
  const sign = Math.sign(cross(b[0], b[1], b[2]));
  for (let i = 0; i < 4; i++) {
    const next: Point[] = [];
    const side = (p: Point) => sign * cross(b[i], b[(i + 1) % 4], p);
    for (let j = 0; j < a.length; j++) {
      const p = a[j],
        q = a[(j + 1) % a.length],
        u = side(p),
        v = side(q);
      if (u >= 0) next.push(p);
      if (u < 0 !== v < 0) {
        const t = u / (u - v);
        next.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
    a = next;
  }
  return area(a);
}
export function overlaps(cell: Layout, base: Matrix, shape: Shape) {
  const box = corners(base, shape.viewBox);
  const threshold = area(box) * (0.5 + 1e-10);
  let original = false;
  for (const m of copies(cell, base, shape, bounds(box))) {
    if (!original && m.every((v, i) => Math.abs(v - base[i]) < 1e-9)) {
      original = true;
      continue;
    }
    if (intersection(box, corners(m, shape.viewBox)) > threshold) return true;
  }
  return false;
}
