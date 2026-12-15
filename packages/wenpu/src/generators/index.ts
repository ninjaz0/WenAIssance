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

function returningArm(a: number, r: number): Point[] {
  // 外折距字心 40，第一折离字心和外折都至少 14，最粗的笔画之间仍留 4。
  const b = 40;
  // 右臂从中心向上折，绕回上边中点。正负偏移分别描出这条臂的两侧。
  function edge(t: number): Point[] {
    return [
      [a + t, t],
      [a + t, -a + t],
      [b + t, -a + t],
      [b + t, -b - t],
      [t, -b - t],
      [t, -50],
    ];
  }
  return [[r, r], ...edge(r), ...edge(-r).reverse()];
}

const wan: Generator = ({ arm, stroke, direction, style = "linked" }) => {
  const r = count(stroke, 8, 3, 10) / 2,
    t = r / 2;
  const paths: Geometry["paths"] = [];

  // 四臂共用中心转角，连成单一轮廓。外围的接笔则各自闭合。
  function fourfold(side: Point[], separate = false) {
    const quarters: string[] = [];
    for (let k = 0; k < 4; k++) {
      quarters.push(
        side.map(([x, y]) => [direction === "right" ? -x : x, y]).join("L"),
      );
      side = side.map(([x, y]) => [y, -x]);
    }
    return `M${quarters.join(separate ? "ZM" : "L")}Z`;
  }

  function bentArm(bend: number, end: number): Point[] {
    return [
      [r, r],
      [bend + r, r],
      [bend + r, -end],
      [bend - r, -end],
      [bend - r, -r],
    ];
  }

  // 细线伸进主笔，主笔后画，避免接头处露底。
  function stem(x: number, start: number, end: number) {
    const points: Point[] = [
      [x - t, -start + t],
      [x + t, -start + t],
      [x + t, -end],
      [x - t, -end],
    ];
    paths.push({ d: fourfold(points, true), fillIndex: 1 });
  }

  let side: Point[];
  if (style === "legacy") {
    side = returningArm(count(arm, 20, 14, 26), r);
  } else if (style === "framed") {
    // 臂端接方框，框的四边中点各伸出一笔接邻框。
    const a = count(arm, 25, 14, 26),
      outer = 40 + t,
      inner = 40 - t;
    const frame = `M-${outer} -${outer}H${outer}V${outer}H-${outer}Z`;
    const hole = `M-${inner} -${inner}V${inner}H${inner}V-${inner}Z`;
    paths.push({ d: frame + hole, fillIndex: 1 });
    stem(a, a, 40);
    stem(0, 40, 50);
    side = bentArm(a, a);
  } else {
    // 未知形制也用 linked。邻字中心相差 (50, -50)，两臂在中点相接。
    const a = count(arm, 25, 14, 25);
    side = bentArm(25, a);
    if (a < 25) stem(25, a, 25);
  }
  paths.push({ d: fourfold(side), fillIndex: 0 });
  return { viewBox: [-50, -50, 100, 100], paths };
};

// 以中心到边的垂距定正六边形，顶点朝上。内轮廓反向，非零填充下保留格内底色。
function hexagon(apothem: number, reverse: boolean) {
  const x = apothem,
    y = x / Math.sqrt(3);
  const points: Point[] = [
    [0, -2 * y],
    [x, -y],
    [x, y],
    [0, 2 * y],
    [-x, y],
    [-x, -y],
  ];
  if (reverse) points.reverse();
  return `M${points.join("L")}Z`;
}

const tortoise: Generator = ({ stroke, double, ornament }) => {
  const r = count(stroke, 4, 2, 8) / 2;
  const paths: Geometry["paths"] = [];
  function ring(outer: number) {
    paths.push({
      d: hexagon(outer, false) + hexagon(outer - r, true),
      fillIndex: 0,
    });
  }
  // 相邻两格各出半笔，共边合成整笔。内框与外框间留一笔空隙。
  ring(50);
  if (double === true) ring(50 - 3 * r);
  if (ornament === "dot")
    paths.push({ d: "M6 0A6 6 0 1 1 -6 0A6 6 0 1 1 6 0Z", fillIndex: 1 });
  const radius = 100 / Math.sqrt(3);
  return { viewBox: [-50, -radius, 100, 2 * radius], paths };
};

export const generators = new Map<string, Generator>([
  ["meander", meander],
  ["rosette", rosette],
  ["wan", wan],
  ["tortoise", tortoise],
]);
