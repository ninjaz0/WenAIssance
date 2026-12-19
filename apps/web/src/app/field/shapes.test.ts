import { expect, it } from "vitest";
import { onFret, rosette } from "./shapes";

it("团花按折数旋转对称", () => {
  const region = rosette(8);
  const step = Math.PI / 4;
  for (const [r, a] of [
    [0.1, 0.3],
    [0.5, 0.05],
    [0.7, 0.4],
    [0.85, 0.02],
    [0.95, 0.1],
  ]) {
    const base = region(r * Math.cos(a), r * Math.sin(a));
    for (let k = 1; k < 8; k++)
      expect(
        region(r * Math.cos(a + k * step), r * Math.sin(a + k * step)),
      ).toBe(base);
  }
});

it("团花外沿是一圈联珠，最外面留空", () => {
  const region = rosette(8);
  expect(region(1.1 / 1.16, 0)).toBe(3);
  expect(region(0, 0.99)).toBe(-1);
  expect(region(0.15, 0)).toBe(2);
});

it("回纹笔画从左下起笔，单元中心和边角留空", () => {
  // 第一笔是 u = 0.15 的竖线。
  expect(onFret(0.15, 0.5, 0.05)).toBe(true);
  expect(onFret(0.5, 0.15, 0.05)).toBe(true);
  expect(onFret(0.25, 0.5, 0.05)).toBe(false);
  expect(onFret(0.02, 0.02, 0.05)).toBe(false);
  // 笔画加宽后能盖住原本的空隙。
  expect(onFret(0.25, 0.5, 0.11)).toBe(true);
});
