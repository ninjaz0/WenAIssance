import { expect, it } from "vitest";
import {
  insetQuad,
  latticeLines,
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
