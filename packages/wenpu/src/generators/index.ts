import type { Point } from "../types.ts";
export type Geometry = {
  viewBox: [number, number, number, number];
  paths: { d: string; fillIndex: number }[];
};
type Generator = (params: Record<string, unknown>) => Geometry;
function count(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}

// 方螺旋沿中心线向两侧各扩半个笔宽，拐角取相邻边的交点。
const meander: Generator = ({ turns }) => {
  const n = count(turns, 2, 1, 6);
  const side = 4 * n + 1;
  const directions: Point[] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  let x = 0.5,
    y = 0.5;
  const left: Point[] = [],
    right: Point[] = [];
  for (let i = 0; i <= 4 * n; i++) {
    const [dx, dy] = directions[i % 4],
      [px, py] = directions[(i + 3) % 4];
    const u = i === 0 ? -0.5 : i === 4 * n ? 0.5 * px : 0;
    const v = i === 4 * n ? 0.5 * py : 0;
    const nx = -0.5 * ((i === 0 ? 0 : py) + (i === 4 * n ? 0 : dy)),
      ny = 0.5 * ((i === 0 ? 0 : px) + (i === 4 * n ? 0 : dx));
    left.push([x + u + nx, y + v + ny]);
    right.push([x + u - nx, y + v - ny]);
    const len = side - 1 - 2 * Math.floor(i / 2);
    x += dx * len;
    y += dy * len;
  }
  return {
    viewBox: [0, 0, side, side],
    paths: [{ d: `M${left.concat(right.reverse()).join("L")}Z`, fillIndex: 0 }],
  };
};

const rosette: Generator = (params) => {
  const n = count(params.n, 8, 3, 32),
    layers = count(params.layers, 2, 1, 6);
  const paths: Geometry["paths"] = [];
  for (let layer = 0; layer < layers; layer++) {
    const radius = 50 * (1 - (0.72 * layer) / layers);
    const breadth = radius * Math.sin(Math.PI / n);
    let d = "";
    for (let k = 0; k < n; k++) {
      const angle = ((k + 0.5 * layer) * 2 * Math.PI) / n;
      const c = Math.cos(angle),
        s = Math.sin(angle);
      function p(x: number, y: number) {
        return [
          50 + x * breadth * c + y * radius * s,
          50 + x * breadth * s - y * radius * c,
        ]
          .map((v) => Number(v.toFixed(4)))
          .join(" ");
      }
      d += `M${p(0, 0.06)} C${p(-0.58, 0.25)} ${p(-0.94, 0.57)} ${p(-0.47, 0.78)} Q${p(-0.12, 0.92)} ${p(0, 1)} Q${p(0.12, 0.92)} ${p(0.47, 0.78)} C${p(0.94, 0.57)} ${p(0.58, 0.25)} ${p(0, 0.06)}Z`;
      // 反向勾出瓣心的水滴形留白，露出下层颜色。
      d += `M${p(0, 0.42)} Q${p(0.31, 0.59)} ${p(0, 0.83)} Q${p(-0.31, 0.59)} ${p(0, 0.42)}Z`;
    }
    paths.push({ d, fillIndex: layer });
  }
  paths.push({
    d: "M59 50A9 9 0 1 1 41 50A9 9 0 1 1 59 50Z",
    fillIndex: layers,
  });
  return { viewBox: [0, 0, 100, 100], paths };
};
export const generators = new Map<string, Generator>([
  ["meander", meander],
  ["rosette", rosette],
]);
