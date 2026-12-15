import { it, expect } from "vitest";
import {
  checkSkirt,
  dimensions,
  pleatSample,
  section,
  skirt,
  strips,
} from "./pleat";
it("闭合后逐像素拼回褶面，里纹从独立坐标取样", () => {
  const { p, d, count } = skirt;
  const face: number[] = [],
    inner: number[] = [];
  for (const strip of strips(skirt)) {
    if (strip.side !== 0 || strip.region === "door") continue;
    for (let i = 0; i < strip.w; i++) {
      const u = strip.u - skirt.door + i;
      expect(pleatSample(u, skirt)).toEqual({
        region: strip.region,
        x: strip.x + i,
      });
      (strip.region === "face" ? face : inner).push(strip.x + i);
    }
  }
  expect(face).toEqual(Array.from({ length: p * count }, (_, i) => i));
  expect(inner).toEqual(Array.from({ length: 2 * d * count }, (_, i) => i));
});
it("开合前后折板边界与 2D 面料对齐，闭合时两条外棱重合", () => {
  const fabric = strips(skirt);
  for (const open of [0, 0.5, 1]) {
    const row = section(skirt, 1, open);
    expect(row.map((v) => v.u)).toEqual([
      ...fabric.map((v) => v.u),
      dimensions(skirt).used,
    ]);
    expect(section(skirt, 0, open)).toEqual(section(skirt, 0, 0));
    const gap = Math.hypot(row[2].x - row[4].x, row[2].z - row[4].z);
    if (open === 0) expect(gap).toBeCloseTo(0);
    else expect(gap).toBeGreaterThan(0);
  }
});
it("无效褶数、尺寸、腰围与幅宽返回 G003", () => {
  expect(checkSkirt(skirt)).toEqual([]);
  for (const delta of [
    { count: 2.5 },
    { p: 0 },
    { d: -5 },
    { waist: 800 },
    { width: 1200 },
    { d: 90 },
    { hem: 900 },
  ]) {
    expect(checkSkirt({ ...skirt, ...delta })[0].rule).toBe("G003");
  }
});
