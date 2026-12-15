import { expect, it } from "vitest";
import { flatten } from "../check/path.ts";
import { generators } from "../generators/index.ts";
import type { Point } from "../types.ts";

function generator(name: string) {
  const build = generators.get(name);
  if (!build) throw new Error(`未注册生成器 ${name}`);
  return build;
}
const wan = generator("wan"),
  tortoise = generator("tortoise");

it("卍字按整百分比取臂长和笔宽，越界夹紧，非法值回退，忽略未知参数", () => {
  expect(wan({})).toEqual(wan({ arm: 20, stroke: 8, direction: "left" }));
  expect(wan({ arm: 0, stroke: -1 })).toEqual(wan({ arm: 14, stroke: 3 }));
  expect(wan({ arm: 99, stroke: 99 })).toEqual(wan({ arm: 26, stroke: 10 }));
  expect(wan({ arm: 19.5, stroke: 8.4 })).toEqual(wan({}));
  expect(wan({ arm: NaN, stroke: "3", direction: "x", n: 3 })).toEqual(wan({}));
});

// 全部边均为横竖线，非相邻边的包围盒只要相交，就存在交叉、重合或自接触。
function simpleOrthogonal(points: Point[]) {
  const edges = points.map(([x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return [Math.min(x, u), Math.max(x, u), Math.min(y, v), Math.max(y, v)];
  });
  return edges.every(([l, r, t, b], i) => {
    if ((l === r) === (t === b)) return false;
    for (let j = i + 2; j < edges.length; j++) {
      if (i === 0 && j === edges.length - 1) continue;
      const [x, u, y, v] = edges[j];
      if (l <= u && x <= r && t <= v && y <= b) return false;
    }
    return true;
  });
}

it("卍字全部臂长、笔宽和旋向均为单一闭合轮廓，四边中点各留一个等宽接头", () => {
  for (let arm = 14; arm <= 26; arm++)
    for (let stroke = 3; stroke <= 10; stroke++)
      for (const direction of ["left", "right"]) {
        const { viewBox, paths } = wan({ arm, stroke, direction });
        expect(viewBox).toEqual([-50, -50, 100, 100]);
        expect(paths).toHaveLength(1);
        const [{ d, fillIndex }] = paths;
        expect(fillIndex).toBe(0);
        expect(d).toMatch(/^M[^MZ]+Z$/);
        const [outline] = flatten(d);
        expect(simpleOrthogonal(outline)).toBe(true);
        for (const axis of [0, 1]) {
          expect(outline.every((p) => Math.abs(p[axis]) <= 50)).toBe(true);
          for (const edge of [-50, 50]) {
            const ends = outline
              .filter((p) => p[axis] === edge)
              .map((p) => p[1 - axis]);
            expect(ends.sort((a, b) => a - b)).toEqual([
              -stroke / 2,
              stroke / 2,
            ]);
          }
        }
      }
});

it("龟背缺省为素格，笔宽夹紧取整，内框和圆点独立开关", () => {
  expect(tortoise({})).toEqual(
    tortoise({ stroke: 4, double: false, ornament: "none" }),
  );
  expect(tortoise({ stroke: -1 })).toEqual(tortoise({ stroke: 2 }));
  expect(tortoise({ stroke: 99 })).toEqual(tortoise({ stroke: 8 }));
  expect(tortoise({ stroke: 3.5 })).toEqual(tortoise({}));
  expect(
    tortoise({ stroke: Infinity, double: "true", ornament: "x", n: 3 }),
  ).toEqual(tortoise({}));
  expect(tortoise({}).paths).toHaveLength(1);
  const outer = tortoise({}).paths[0];
  const [frame, inner, dot] = tortoise({ double: true, ornament: "dot" }).paths;
  expect(frame).toEqual(outer);
  expect(tortoise({ double: true }).paths).toEqual([outer, inner]);
  expect(tortoise({ ornament: "dot" }).paths).toEqual([outer, dot]);
  expect(dot.fillIndex).toBe(1);
  expect(dot.d).toMatch(/^M[^MZ]+Z$/);
  for (const [x, y] of flatten(dot.d)[0])
    expect(Math.hypot(x, y)).toBeCloseTo(6);
});

it("龟背内外框都是同心正六边形，顶点依次相隔正负 60°，轮廓反向且互不相交", () => {
  for (let stroke = 2; stroke <= 8; stroke++) {
    const { viewBox, paths } = tortoise({ stroke, double: true });
    expect(viewBox[3] / viewBox[2]).toBeCloseTo(2 / Math.sqrt(3));
    const r = stroke / 2;
    for (const [i, { d, fillIndex }] of paths.entries()) {
      expect(fillIndex).toBe(0);
      expect(d.match(/[MZ]/g)).toEqual(["M", "Z", "M", "Z"]);
      for (const [j, loop] of flatten(d).entries()) {
        expect(loop).toHaveLength(6);
        const radius = (2 * (50 - (3 * i + j) * r)) / Math.sqrt(3);
        for (const [k, [x, y]] of loop.entries()) {
          const [u, v] = loop[(k + 1) % 6];
          expect(Math.hypot(x, y)).toBeCloseTo(radius);
          expect(Math.atan2(x * v - y * u, x * u + y * v)).toBeCloseTo(
            ((j === 0 ? 1 : -1) * Math.PI) / 3,
          );
        }
      }
    }
  }
});
