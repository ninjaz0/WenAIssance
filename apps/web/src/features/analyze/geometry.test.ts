import { expect, it } from "vitest";
import {
  area,
  clipSegment,
  insetQuad,
  latticeLines,
  MIN_ROI_AREA,
  moveCorner,
  rectFrom,
  roiProblem,
  toImage,
} from "./geometry";

it("屏幕坐标按显示尺寸换成原图像素，并夹在图内", () => {
  const box = { left: 10, top: 20, width: 200, height: 100 };
  const size = { width: 4000, height: 2000 };
  expect(toImage(box, size, 110, 70)).toEqual([2000, 1000]);
  expect(toImage(box, size, -50, 500)).toEqual([0, 2000]);
  expect(toImage({ ...box, width: 0 }, size, 110, 70)).toEqual([0, 0]);
});

it("任意两个对角点得到左上、右上、右下、左下顺序的矩形", () => {
  expect(rectFrom([300, 40], [100, 200])).toEqual([
    [100, 40],
    [300, 40],
    [300, 200],
    [100, 200],
  ]);
  expect(insetQuad({ width: 1000, height: 500 })).toEqual([
    [100, 50],
    [900, 50],
    [900, 450],
    [100, 450],
  ]);
});

it("框选太小、四点自交或凹时提示，凸四边形通过", () => {
  const ok = insetQuad({ width: 1000, height: 500 });
  expect(roiProblem({ type: "rect", points: ok })).toBeNull();
  expect(
    roiProblem({ type: "rect", points: rectFrom([0, 0], [10, 300]) }),
  ).toMatch(/太小/);
  expect(
    roiProblem({
      type: "quad",
      points: [
        [100, 100],
        [900, 80],
        [850, 420],
        [120, 400],
      ],
    }),
  ).toBeNull();
  const crossed: typeof ok = [ok[0], ok[2], ok[1], ok[3]];
  expect(roiProblem({ type: "quad", points: crossed })).toMatch(/凸四边形/);
  const concave: typeof ok = [ok[0], ok[1], [500, 100], ok[3]];
  expect(roiProblem({ type: "quad", points: concave })).toMatch(/凸四边形/);
});

it("四方连续画两族线，二方连续只画垂直于 a 的分隔线，基向量过短不画", () => {
  const size = { width: 1400, height: 953 };
  const grid = latticeLines(size, [280, 0], [0, 200]);
  const vertical = grid.filter(([x1, , x2]) => x1 === x2);
  const horizontal = grid.filter(([, y1, , y2]) => y1 === y2);
  expect(vertical.length + horizontal.length).toBe(grid.length);
  // 过图中心的竖线和横线都在
  expect(vertical.some(([x]) => x === 700)).toBe(true);
  expect(vertical.some(([x]) => x === 980)).toBe(true);
  expect(horizontal.some(([, y]) => y === 476.5 + 200)).toBe(true);

  const band = latticeLines(size, [300, 0], [0, 0]);
  expect(band.length).toBeGreaterThan(0);
  expect(band.every(([x1, , x2]) => x1 === x2)).toBe(true);

  expect(latticeLines(size, [2, 0], [0, 200])).toEqual([]);
});

it("已知循环单元时，晶格贴着花回四边，不穿过图心", () => {
  const grid = latticeLines(
    { width: 500, height: 400 },
    [100, 0],
    [0, 80],
    [200, 160],
  );
  const xs = grid.filter(([x, , x2]) => x === x2).map(([x]) => x);
  const ys = grid.filter(([, y, , y2]) => y === y2).map(([, y]) => y);
  expect(xs).toEqual([0, 100, 200, 300, 400, 500]);
  expect(ys).toEqual([0, 80, 160, 240, 320, 400]);
});

it("最小框选按服务端的面积下限判断：32×32 拦下，12×600 和 64×64 放行", () => {
  expect(MIN_ROI_AREA).toBe(4096);
  const rect = (w: number, h: number) => ({
    type: "rect" as const,
    points: rectFrom([0, 0], [w, h]),
  });
  expect(roiProblem(rect(32, 32))).toMatch(/太小/);
  expect(roiProblem(rect(12, 600))).toBeNull();
  expect(roiProblem(rect(64, 64))).toBeNull();
  expect(roiProblem(rect(64, 63))).toMatch(/太小/);
  expect(area(rectFrom([10, 10], [74, 74]))).toBe(4096);
});

it("晶格线都裁在图内，斜格和带状也一样", () => {
  const size = { width: 1400, height: 953 };
  const inside = ([x1, y1, x2, y2]: number[]) =>
    [x1, x2].every((x) => x >= -1e-6 && x <= size.width + 1e-6) &&
    [y1, y2].every((y) => y >= -1e-6 && y <= size.height + 1e-6);
  for (const [a, b] of [
    [
      [280, 0],
      [0, 200],
    ],
    [
      [173, 41],
      [-60, 190],
    ],
    [
      [300, 0],
      [0, 0],
    ],
    [
      [97, 97],
      [0, 0],
    ],
  ] as [[number, number], [number, number]][]) {
    const lines = latticeLines(size, a, b);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every(inside)).toBe(true);
  }
  expect(clipSegment([-10, 5, 20, 5], { width: 10, height: 10 })).toEqual([
    0, 5, 10, 5,
  ]);
  expect(clipSegment([-10, -5, 20, -5], { width: 10, height: 10 })).toBeNull();
});

it("移动角点：矩形保持横平竖直，四点只动一个角，都夹在图内", () => {
  const size = { width: 1000, height: 500 };
  const rect = { type: "rect" as const, points: insetQuad(size) };
  expect(moveCorner(rect, 2, [700, 300], size).points).toEqual([
    [100, 50],
    [700, 50],
    [700, 300],
    [100, 300],
  ]);
  expect(moveCorner(rect, 0, [-50, 900], size).points).toEqual([
    [0, 450],
    [900, 450],
    [900, 500],
    [0, 500],
  ]);
  const quad = { type: "quad" as const, points: insetQuad(size) };
  expect(moveCorner(quad, 1, [950, 20], size).points).toEqual([
    [100, 50],
    [950, 20],
    [900, 450],
    [100, 450],
  ]);
});
