import { apply } from "../symmetry/matrix.ts";
import type { Matrix } from "../symmetry/matrix.ts";
import type { Point, Wenpu } from "../types.ts";
import type { Shape } from "../render/expand.ts";
import { flatten } from "./path.ts";

type Crossing = { x: number; delta: number };
type Grid = {
  width: number;
  height: number;
  sx: number;
  sy: number;
  span: (row: number, from: number, to: number, color: number) => void;
};
function dimensions(w: number, h: number, scale: number) {
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  return {
    width,
    height,
    sx: width / w,
    sy: height / h,
  };
}
// 在像素中心取样，边的纵向区间左闭右开，按非零环绕数填色。
function paint(grid: Grid, m: Matrix, paths: Point[][], color: number) {
  const { width, height, sx, sy, span } = grid;
  const rows = new Map<number, Crossing[]>();
  for (const path of paths) {
    if (path.length < 3) continue;
    let [x, y] = apply(m, path[path.length - 1]);
    for (const point of path) {
      const [u, v] = apply(m, point);
      const first = Math.max(0, Math.ceil(Math.min(y, v) * sy - 0.5));
      const end = Math.min(height, Math.ceil(Math.max(y, v) * sy - 0.5));
      for (let row = first; row < end; row++) {
        const line = rows.get(row) ?? [];
        const at = x + (((row + 0.5) / sy - y) * (u - x)) / (v - y);
        line.push({
          x: Math.min(width, Math.max(0, Math.ceil(at * sx - 0.5))),
          delta: y < v ? 1 : -1,
        });
        rows.set(row, line);
      }
      x = u;
      y = v;
    }
  }
  for (const [row, line] of rows) {
    line.sort((a, b) => a.x - b.x);
    let winding = 0,
      start = 0;
    for (const { x, delta } of line) {
      if (!winding) start = x;
      winding += delta;
      if (!winding && x > start) span(row, start, x, color);
    }
  }
}

// 工艺检查只保存有墨的扫描段。横、纵两个方向分别扫描，复用一行像素缓冲，
// 大尺寸花回也可按目标 dpi 计算，无需分配整幅高分辨率图像。
function scanLines(w: number, h: number, scale: number) {
  const size = dimensions(w, h, scale);
  const rows = new Map<number, number[]>();
  const grid: Grid = {
    ...size,
    span(row, from, to, color) {
      const spans = rows.get(row) ?? [];
      spans.push(from, to, color);
      rows.set(row, spans);
    },
  };
  function minimum() {
    const { width, sx } = size;
    const ink = new Uint32Array(width + 1);
    const gap = new Uint32Array(width + 1);
    let inkTotal = 0,
      gapTotal = 0;
    const record = (color: number, length: number) => {
      if (length <= 0) return;
      if (color) {
        ink[length]++;
        inkTotal++;
      } else {
        gap[length]++;
        gapTotal++;
      }
    };
    const data = new Uint8Array(width);
    for (const spans of rows.values()) {
      data.fill(0);
      for (let i = 0; i < spans.length; i += 3)
        data.fill(spans[i + 2], spans[i], spans[i + 1]);
      // 跨花回合并首尾同色段，零值段为间隙。
      let first = data[0] === data[width - 1] ? -1 : 0,
        last = 0;
      for (let i = 1; i < width; i++) {
        if (data[i] === data[i - 1]) continue;
        if (first === -1) first = i;
        else record(data[last], i - last);
        last = i;
      }
      if (first !== -1) record(data[last], width - last + first);
    }
    const quantile = (counts: Uint32Array, total: number) => {
      if (!total) return Infinity;
      // 取第 10 百分位，避免菱形或花瓣尖端 1 像素顶点导致误报。
      const target = Math.max(1, Math.ceil(total * 0.1));
      let seen = 0;
      for (let len = 1; len <= width; len++) {
        seen += counts[len];
        if (seen >= target) return len / sx;
      }
      return Infinity;
    };
    return Math.min(quantile(ink, inkTotal), quantile(gap, gapTotal));
  }
  return { grid, minimum };
}
export function scanner(w: Wenpu) {
  const { w: width, h: height } = w.repeat;
  const size = dimensions(width, height, 256 / Math.max(width, height));
  const data = new Uint8Array(size.width * size.height);
  const layer: Grid = {
    ...size,
    span(row, from, to, color) {
      data.fill(color, row * size.width + from, row * size.width + to);
    },
  };
  const alpha = new Float32Array(data.length);
  const cache = new Map<string, Point[][]>();
  const colors = new Map(w.palette.map((c) => [c.hex, 1]));
  let index = 0;
  for (const key of colors.keys()) colors.set(key, ++index);
  const scale = (w.craft?.dpi ?? 300) / 25.4;
  const horizontal = scanLines(width, height, scale),
    vertical = scanLines(height, width, scale);
  let hasVector = false;
  return {
    draw(shape: Shape, m: Matrix) {
      if (shape.href !== undefined) {
        const [, , a, b] = shape.viewBox;
        paint(
          layer,
          m,
          [
            [
              [0, 0],
              [a, 0],
              [a, b],
              [0, b],
            ],
          ],
          1,
        );
        return;
      }
      shape.paths.forEach(({ d }, i) => {
        const color = colors.get(shape.colors[i]);
        if (!color) return;
        let path = cache.get(d);
        if (!path) {
          path = flatten(d);
          cache.set(d, path);
        }
        paint(layer, m, path, 1);
        if (w.craft?.min_line_mm) {
          hasVector = true;
          paint(horizontal.grid, m, path, color);
          const [a, b, c, d, e, f] = m;
          paint(vertical.grid, [b, a, d, c, f, e], path, color);
        }
      });
    },
    finishLayer(opacity: number) {
      for (let i = 0; i < alpha.length; i++)
        if (data[i]) alpha[i] += opacity * (1 - alpha[i]);
      data.fill(0);
    },
    coverage: () => alpha.reduce((a, b) => a + b, 0) / alpha.length,
    minimum: () =>
      hasVector ? Math.min(horizontal.minimum(), vertical.minimum()) : Infinity,
  };
}
