// 解纹页的纯几何计算：框选坐标、屏幕到原图的换算、晶格线。不依赖 DOM，便于单测。

export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export type Roi = { type: "rect" | "quad"; points: Quad };
export type Size = { width: number; height: number };

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

/** 屏幕坐标换成原图像素。`box` 是图片在屏幕上的位置和大小。 */
export function toImage(
  box: { left: number; top: number; width: number; height: number },
  natural: Size,
  clientX: number,
  clientY: number,
): Point {
  if (box.width <= 0 || box.height <= 0) return [0, 0];
  const x = ((clientX - box.left) / box.width) * natural.width;
  const y = ((clientY - box.top) / box.height) * natural.height;
  return [
    Math.round(clamp(x, 0, natural.width)),
    Math.round(clamp(y, 0, natural.height)),
  ];
}

/** 两个对角点围成的矩形，按左上、右上、右下、左下排列。 */
export function rectFrom(a: Point, b: Point): Quad {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** 四点框选的初始位置：向内缩进 10%。 */
export function insetQuad(size: Size, ratio = 0.1): Quad {
  const dx = Math.round(size.width * ratio);
  const dy = Math.round(size.height * ratio);
  return rectFrom([dx, dy], [size.width - dx, size.height - dy]);
}

function cross(o: Point, a: Point, b: Point) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** 服务端的最小框选面积（像素²），与 services/vision 的 validate_roi 一致。 */
export const MIN_ROI_AREA = 64 * 64;

/** 多边形面积（鞋带公式），点按顺序排列。 */
export function area(points: readonly Point[]): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length] as Point;
    sum += p[0] * q[1] - q[0] * p[1];
  });
  return Math.abs(sum) / 2;
}

/** 框选能不能交给服务：面积不小于服务端下限；四点要构成不自交的凸四边形。 */
export function roiProblem(roi: Roi): string | null {
  const p = roi.points;
  if (roi.type === "quad") {
    const turns = [0, 1, 2, 3].map((i) =>
      Math.sign(cross(p[i], p[(i + 1) % 4], p[(i + 2) % 4])),
    );
    if (turns.some((t) => t === 0) || new Set(turns).size !== 1)
      return "四个点要按顺序围成凸四边形，请拖动角点调整";
  }
  if (area(p) < MIN_ROI_AREA) return "框选太小，请框大一点";
  return null;
}

/**
 * 移动第 index 个角点到 to（夹在图内）。矩形保持横平竖直：对角点不动，其余两点跟着变。
 */
export function moveCorner(
  roi: Roi,
  index: number,
  to: Point,
  size: Size,
): Roi {
  const p: Point = [
    Math.round(clamp(to[0], 0, size.width)),
    Math.round(clamp(to[1], 0, size.height)),
  ];
  if (roi.type === "rect") {
    const opposite = roi.points[(index + 2) % 4] as Point;
    return { type: "rect", points: rectFrom(p, opposite) };
  }
  const points = roi.points.map((q, i) => (i === index ? p : q)) as Quad;
  return { type: "quad", points };
}

export function isQuad(value: unknown): value is Quad {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(
      (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
    )
  );
}

export type Segment = [number, number, number, number];

/** 把线段裁到 [0, w] × [0, h] 内（Liang–Barsky），完全在外时返回 null。 */
export function clipSegment(seg: Segment, size: Size): Segment | null {
  const [x1, y1, x2, y2] = seg;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, x1],
    [dx, size.width - x1],
    [-dy, y1],
    [dy, size.height - y1],
  ] as const) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  if (t0 === t1) return null;
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
}

/**
 * 工作图上的晶格线段 [x1, y1, x2, y2]，以循环单元首角为原点，缺失时用图中心，裁到图内，不会画到图外挡住别的控件。
 * 四方连续沿 a、b 各画一族平行线；二方连续（b 为零向量）只在 a 方向上画垂直于 a 的分隔线。
 * a 太短时返回空数组，避免画出成千上万条线。
 */
export function latticeLines(
  size: Size,
  a: Point,
  b: Point,
  origin: Point = [size.width / 2, size.height / 2],
): Segment[] {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  if (la < 4) return [];
  const diag = Math.hypot(size.width, size.height);
  const line = (x: number, y: number, d: Point): Segment => [
    x - d[0],
    y - d[1],
    x + d[0],
    y + d[1],
  ];
  if (lb < 4) {
    const n = Math.ceil(diag / la) + 1;
    const d: Point = [(-a[1] / la) * diag, (a[0] / la) * diag];
    const lines: Segment[] = [];
    for (let k = -n; k <= n; k++)
      lines.push(line(origin[0] + k * a[0], origin[1] + k * a[1], d));
    return clipAll(lines, size);
  }
  const lines: Segment[] = [];
  for (const [u, v, lv] of [
    [a, b, lb],
    [b, a, la],
  ] as const) {
    const n = Math.ceil(diag / Math.min(la, lb)) + 1;
    const d: Point = [(v[0] / lv) * diag, (v[1] / lv) * diag];
    for (let k = -n; k <= n; k++)
      lines.push(line(origin[0] + k * u[0], origin[1] + k * u[1], d));
  }
  return clipAll(lines, size);
}

const clipAll = (lines: Segment[], size: Size) =>
  lines.flatMap((seg) => {
    const clipped = clipSegment(seg, size);
    return clipped ? [clipped] : [];
  });
