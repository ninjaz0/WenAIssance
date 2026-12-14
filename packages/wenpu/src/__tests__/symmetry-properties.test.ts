import { describe, it, expect } from "vitest";
import { renderRegion, renderTile, symmetry } from "../index.ts";
import { renderPixels } from "../node-raster.ts";
import { identity, multiply, apply, translate } from "../symmetry/matrix.ts";
import type { Matrix } from "../symmetry/matrix.ts";
import type {
  PatternLayer,
  WallpaperGroup,
  FriezeGroup,
  Point,
} from "../types.ts";
import { sample } from "./sample.ts";

type Picture = Awaited<ReturnType<typeof renderPixels>>;
function alpha(image: Picture, x: number, y: number) {
  const { width: w, height: h, pixels } = image;
  const i = ((x % w) + w) % w,
    j = ((y % h) + h) % h;
  return pixels[4 * (j * w + i) + 3] / 255;
}
// 归一化坐标以像素中心为采样点，周期边界也做双线性插值。
function sampleAlpha(image: Picture, u: number, v: number) {
  const x = u * image.width - 0.5,
    y = v * image.height - 0.5;
  const i = Math.floor(x),
    j = Math.floor(y);
  const a = x - i,
    b = y - j;
  return (
    (1 - b) * ((1 - a) * alpha(image, i, j) + a * alpha(image, i + 1, j)) +
    b * ((1 - a) * alpha(image, i, j + 1) + a * alpha(image, i + 1, j + 1))
  );
}
function error(
  a: Picture,
  b: Picture,
  map: (x: number, y: number) => Point,
  isolated = false,
) {
  let difference = 0,
    ink = 0;
  for (let j = 0; j < a.height; j += 2)
    for (let i = 0; i < a.width; i += 2) {
      const v = alpha(a, i, j);
      const [x, y] = map((i + 0.5) / a.width, (j + 0.5) / a.height);
      // 团花只在本单元内绕中心旋转，矩形平移晶格没有六重旋转对称性。
      const outside = isolated && (x < 0 || y < 0 || x >= 1 || y >= 1);
      difference += Math.abs(v - (outside ? 0 : sampleAlpha(b, x, y)));
      ink += v;
    }
  expect(ink).toBeGreaterThan(100);
  return difference / ink;
}
const wallpaper: Record<WallpaperGroup, number> = {
  p1: 1,
  p2: 2,
  pm: 2,
  pg: 2,
  cm: 2,
  pmm: 4,
  pmg: 4,
  pgg: 4,
  cmm: 4,
  p4: 4,
  p4m: 8,
  p4g: 8,
  p3: 3,
  p3m1: 6,
  p31m: 6,
  p6: 6,
  p6m: 12,
};
const frieze: Record<FriezeGroup, number> = {
  p1: 1,
  p11g: 2,
  p1m1: 2,
  p11m: 2,
  p2: 2,
  p2mg: 4,
  p2mm: 4,
};
const cases: {
  layer: PatternLayer;
  order: number;
  ops: Matrix[];
  centered?: boolean;
  ratio?: number;
}[] = [];
for (const group of Object.keys(wallpaper) as WallpaperGroup[]) {
  const spec = symmetry.groups[group];
  cases.push({
    layer: { type: "wallpaper", id: "a", group, items: [] },
    ops: spec.ops,
    order: wallpaper[group],
    centered: ["cm", "cmm", "p3", "p3m1", "p31m", "p6", "p6m"].includes(group),
    ratio: spec.ratio,
  });
}
for (const group of Object.keys(frieze) as FriezeGroup[]) {
  cases.push({
    layer: { type: "frieze", id: "a", group, items: [] },
    ops: symmetry.friezeGroups[group],
    order: frieze[group],
  });
}
for (const [group, order] of Object.entries({ C3: 3, C6: 6, D4: 8, D6: 12 })) {
  cases.push({
    layer: { type: "rosette", id: "a", group, items: [] },
    ops: symmetry.rosetteOps(group),
    order,
    ratio: 1.2,
  });
}
for (const { layer, order, ops, centered, ratio = 1 } of cases) {
  describe(`${layer.type} / ${layer.group}`, () => {
    const near = (x: number) => Math.abs(x) < 1e-8;
    function equivalent(a: Matrix, b: Matrix) {
      if (!a.slice(0, 4).every((v, i) => near(v - b[i]))) return false;
      const x = a[4] - b[4],
        y = a[5] - b[5];
      if (layer.type === "rosette") return near(x) && near(y);
      const integer = (v: number) => near(v - Math.round(v));
      if (layer.type === "frieze") return integer(x) && near(y);
      return (
        (integer(x) && integer(y)) ||
        (!!centered && integer(x - 0.5) && integer(y - 0.5))
      );
    }
    it("对真平移晶格取模后阶数正确，有单位元、逆元且封闭", () => {
      expect(ops).toHaveLength(order);
      expect(ops.some((op) => equivalent(op, identity))).toBe(true);
      for (const a of ops) {
        expect(ops.filter((b) => equivalent(a, b))).toHaveLength(1);
        expect(ops.some((b) => equivalent(multiply(a, b), identity))).toBe(
          true,
        );
        // 即使操作本身没有平移分量，也要验证它保持整条平移晶格。
        const translations =
          layer.type === "rosette"
            ? []
            : layer.type === "frieze"
              ? [translate(1, 0)]
              : [translate(1, 0), translate(0, 1)];
        if (centered) translations.push(translate(0.5, 0.5));
        for (const vector of translations)
          expect(equivalent(a, multiply(a, vector))).toBe(true);
        for (const b of ops)
          expect(ops.some((c) => equivalent(multiply(a, b), c))).toBe(true);
      }
    });
    const w = 40,
      h = w * ratio;
    function pattern(at: Point, size: number) {
      const doc = sample({
        ...layer,
        items: [{ motif: "f", at, size, rotate: 13 }],
      });
      doc.repeat = { w, h };
      return doc;
    }
    const dpi = 254;
    it("非特殊位置的手性图形在每个操作下不变，任意平移不通过", async () => {
      const doc = pattern(
        layer.type === "rosette" ? [0.28, 0.36] : [0.17, 0.29],
        6,
      );
      const image = await renderPixels(renderTile(doc).svg, dpi);
      for (const op of ops) {
        const map = (x: number, y: number): Point => {
          if (layer.type !== "rosette") return apply(op, [x, y]);
          const [u, v] = apply(op, [(x - 0.5) * w, (y - 0.5) * h]);
          return [u / w + 0.5, v / h + 0.5];
        };
        expect(error(image, image, map, layer.type === "rosette")).toBeLessThan(
          0.12,
        );
      }
      if (centered)
        expect(error(image, image, (x, y) => [x + 0.5, y + 0.5])).toBeLessThan(
          0.12,
        );
      expect(
        error(image, image, (x, y) => [x + 0.137, y + 0.183]),
      ).toBeGreaterThan(0.4);
    });
    it("跨界像素带与双倍花回内部接缝一致，区域原点可分数平移", async () => {
      const doc = pattern([0.018, 0.021], 11);
      const image = await renderPixels(renderTile(doc).svg, dpi);
      const large = await renderPixels(
        renderTile({
          ...doc,
          repeat: { w: 2 * w, h: 2 * h },
          layers: [
            {
              ...layer,
              div: [2, 2],
              items: (doc.layers[0] as PatternLayer).items,
            },
          ],
        }).svg,
        dpi,
      );
      for (const vertical of [true, false]) {
        let delta = 0,
          ink = 0;
        for (let i = -4; i < 4; i++)
          for (let j = 0; j < 400; j++) {
            const t = (j + 0.5) / 400;
            const x = vertical ? (i + 0.5) / image.width : t,
              y = vertical ? t : (i + 0.5) / image.height;
            const a = sampleAlpha(image, x, y);
            const b = sampleAlpha(
              large,
              (x + Number(vertical)) / 2,
              (y + Number(!vertical)) / 2,
            );
            ink += a;
            delta += Math.abs(a - b);
          }
        expect(ink).toBeGreaterThan(20);
        expect(delta / ink).toBeLessThan(0.16);
      }
      const shifted = await renderPixels(
        renderRegion(doc, {
          widthMm: w,
          heightMm: h,
          originMm: [0.37 * w, 0.41 * h],
        }),
        dpi,
      );
      expect(
        error(shifted, image, (x, y) => [x + 0.37, y + 0.41]),
      ).toBeLessThan(0.11);
    });
  });
}
