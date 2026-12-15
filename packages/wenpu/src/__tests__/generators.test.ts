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

it("旧谱缺少形制时仍用 legacy，显式传入未知形制时沿用 linked", () => {
  expect(wan({})).toEqual(
    wan({ style: "legacy", arm: 20, stroke: 8, direction: "left" }),
  );
  const params = { style: "linked", arm: 25, stroke: 8, direction: "left" };
  expect(wan({ style: "unknown" })).toEqual(wan(params));
  expect(wan({ style: 1, arm: 17 })).toEqual(wan({ ...params, arm: 17 }));
});

const wanStyles = [
  { style: "linked", defaultArm: 25, maxArm: 25 },
  { style: "framed", defaultArm: 25, maxArm: 26 },
  { style: "legacy", defaultArm: 20, maxArm: 26 },
];

it.each(wanStyles)(
  "$style 的臂长和笔宽取整、夹紧，非法值回退，忽略未知参数",
  ({ style, defaultArm, maxArm }) => {
    expect(wan({ style, arm: NaN, stroke: "3", direction: "x", n: 3 })).toEqual(
      wan({ style }),
    );
    for (const direction of ["left", "right"]) {
      const params = { style, direction };
      const withSize = (arm: number, stroke: number) =>
        wan({ ...params, arm, stroke });
      expect(wan(params)).toEqual(withSize(defaultArm, 8));
      expect(withSize(0, -1)).toEqual(withSize(14, 3));
      expect(withSize(99, 99)).toEqual(withSize(maxArm, 10));
      expect(withSize(19.5, 8.4)).toEqual(withSize(20, 8));
      expect(withSize(Infinity, NaN)).toEqual(wan(params));
    }
  },
);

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

// 旧版回折和细框方格都从四边中点出笔，每个端面只应有两个顶点。
function expectEdgeJoins(points: Point[], width: number) {
  for (const axis of [0, 1])
    for (const edge of [-50, 50]) {
      const ends = points
        .filter((p) => p[axis] === edge)
        .map((p) => p[1 - axis]);
      expect(ends.sort((a, b) => a - b)).toEqual([-width / 2, width / 2]);
    }
}

it.each(wanStyles)(
  "$style 全部臂长、笔宽和旋向的轮廓均闭合、无自交且不越界",
  ({ style, maxArm }) => {
    for (let arm = 14; arm <= maxArm; arm++)
      for (let stroke = 3; stroke <= 10; stroke++)
        for (const direction of ["left", "right"]) {
          const { viewBox, paths } = wan({ style, arm, stroke, direction });
          expect(viewBox).toEqual([-50, -50, 100, 100]);
          const main = paths.filter((p) => p.fillIndex === 0);
          expect(main).toHaveLength(1);
          expect(main[0].d).toMatch(/^M[^MZ]+Z$(?!\n)/);
          const loops = paths.flatMap(({ d, fillIndex }) => {
            expect([0, 1]).toContain(fillIndex);
            expect(d).toMatch(/^(M[^MZ]+Z)+$(?!\n)/);
            return flatten(d);
          });
          expect(loops.every(simpleOrthogonal)).toBe(true);
          const points = loops.flat();
          expect(
            points.every(([x, y]) => Math.abs(x) <= 50 && Math.abs(y) <= 50),
          ).toBe(true);
          if (style === "legacy") {
            expect(paths).toHaveLength(1);
            expectEdgeJoins(points, stroke);
          }
          if (style === "framed") expectEdgeJoins(points, stroke / 2);
        }
  },
);

it.each(["left", "right"])(
  "linked %s 缺省臂端等宽直连，缩短后才出现半宽接笔",
  (direction) => {
    for (let stroke = 3; stroke <= 10; stroke++) {
      const direct = wan({ style: "linked", direction, stroke }).paths;
      const short = wan({ style: "linked", direction, stroke, arm: 24 }).paths;
      expect(direct.map((p) => p.fillIndex)).toEqual([0]);
      expect(short.map((p) => p.fillIndex)).toEqual([1, 0]);
      const center = direction === "left" ? 25 : -25;
      for (const [path, half] of [
        [direct[0], stroke / 2],
        [short[0], stroke / 4],
      ] as const) {
        const ends = flatten(path.d)
          .flat()
          .filter(([, y]) => y === -25)
          .map(([x]) => x);
        expect(ends.sort((a, b) => a - b)).toEqual([
          center - half,
          center + half,
        ]);
      }
    }
  },
);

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
