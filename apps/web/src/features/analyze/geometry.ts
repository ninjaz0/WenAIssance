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

/** 框选能不能交给服务：边长至少 16 像素；四点要构成不自交的凸四边形。 */
export function roiProblem(roi: Roi): string | null {
  const p = roi.points;
  const side = (i: number) => {
    const [a, b] = [p[i], p[(i + 1) % 4]];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  };
  if ([0, 1, 2, 3].some((i) => side(i) < 16)) return "框选太小，请框大一点";
  if (roi.type === "quad") {
    const turns = [0, 1, 2, 3].map((i) =>
      Math.sign(cross(p[i], p[(i + 1) % 4], p[(i + 2) % 4])),
    );
    if (turns.some((t) => t === 0) || new Set(turns).size !== 1)
      return "四个点要按顺序围成凸四边形，请拖动角点调整";
  }
  return null;
}

export type Segment = [number, number, number, number];

/**
 * 工作图上的晶格线段 [x1, y1, x2, y2]，以图中心为原点。
 * 四方连续沿 a、b 各画一族平行线；二方连续（b 为零向量）只在 a 方向上画垂直于 a 的分隔线。
 * a 太短时返回空数组，避免画出成千上万条线。
 */
export function latticeLines(size: Size, a: Point, b: Point): Segment[] {
  const la = Math.hypot(...a);
  const lb = Math.hypot(...b);
  if (la < 4) return [];
  const o: Point = [size.width / 2, size.height / 2];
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
      lines.push(line(o[0] + k * a[0], o[1] + k * a[1], d));
    return lines;
  }
  const lines: Segment[] = [];
  for (const [u, v, lv] of [
    [a, b, lb],
    [b, a, la],
  ] as const) {
    const n = Math.ceil(diag / Math.min(la, lb)) + 1;
    const d: Point = [(v[0] / lv) * diag, (v[1] / lv) * diag];
    for (let k = -n; k <= n; k++)
      lines.push(line(o[0] + k * u[0], o[1] + k * u[1], d));
  }
  return lines;
}
