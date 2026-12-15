import { expect, it } from "vitest";
import rosette from "../../../contracts/fixtures/wenpu/frieze-rosette.json";
import multi from "../../../contracts/fixtures/wenpu/multi-layer.json";
import * as wenpu from "../../wenpu/src/index";
import { coordinate } from "./collection";
import type { PatternEngine } from "./derive";
import { checkBands } from "./fit";
import { bands } from "./layout";
import { palettes } from "./palettes";
import { checkSkirt, dimensions, skirt } from "./pleat";

const engine: PatternEngine = wenpu;
// 错行回纹与团花改成指定花回，带饰横向只有一段，周期等于花回宽。
function banded(w: number, h: number) {
  const input = {
    ...rosette,
    repeat: { ...rosette.repeat, w, h },
    layers: rosette.layers.map((layer) =>
      layer.type === "frieze" ? { ...layer, div: [1, 2] } : layer,
    ),
  };
  return coordinate(engine, input, palettes[0]);
}

it("S005：横襕和方巾边饰按带高折算边长，采用建议带高后通过", async () => {
  const { records, tiles } = await coordinate(engine, rosette, palettes[0]);
  const check = (params = skirt, scarf = false) =>
    checkBands(
      engine,
      records.border,
      tiles.border,
      bands(params, scarf ? "scarf" : "mamian"),
    );
  const issues = check();
  expect(issues.map((d) => [d.rule, d.level, d.band.region])).toEqual([
    ["S005", "error", "knee_band"],
    ["S005", "error", "hem_band"],
  ]);
  // 边长 360 mm，花回 80 mm、带饰周期 20 mm：膝襕排 23 段，底襕排 14 段。
  expect(issues.map((d) => d.fit)).toEqual([62.61, 102.86]);
  expect(check({ ...skirt, kneeHeight: 62.61, hemHeight: 102.86 })).toEqual([]);
  const [edge, ...rest] = check(skirt, true);
  expect(rest).toEqual([]);
  expect(edge.band.param).toBeUndefined();
  expect(edge.message).toContain("请换用其他纹谱");
});

it("没有带饰图层的纹谱不报 S005", async () => {
  const { records, tiles } = await coordinate(engine, multi, palettes[0]);
  expect(
    checkBands(engine, records.border, tiles.border, bands(skirt, "mamian")),
  ).toEqual([]);
});

it("建议带高不低于下限，也不与下一条带或裙摆重叠", async () => {
  // 花回 200 × 80：膝襕最多 180 mm、底襕最多 130 mm，两条都取 2 段 72 mm，不取 144 mm。
  const wide = await banded(200, 80);
  const check = (params = skirt) =>
    checkBands(
      engine,
      wide.records.border,
      wide.tiles.border,
      bands(params, "mamian"),
    );
  expect(check().map((d) => d.fit)).toEqual([72, 72]);
  const fitted = { ...skirt, kneeHeight: 72, hemHeight: 72 };
  expect(check(fitted)).toEqual([]);
  expect(checkSkirt(fitted)).toEqual([]);
  // 花回 640 × 40，每侧 5 褶、褶面 24 mm：只能排 1 段 18.75 mm，低于 20 mm，不给建议。
  const flat = await banded(640, 40);
  const narrow = { ...skirt, count: 5, p: 24 };
  narrow.waist = dimensions(narrow).waist;
  const issues = checkBands(
    engine,
    flat.records.border,
    flat.tiles.border,
    bands(narrow, "mamian"),
  );
  expect(issues.map((d) => d.fit)).toEqual([undefined, undefined]);
  expect(issues[0].message).toContain("20 mm 到 180 mm 之间没有合适的带高");
});

it("理想带高略超出范围时取边界值，复查 S005 后仍可用", async () => {
  // 600.4 × 40：一段的理想带高 19.99 mm，取 20 mm 时与周期只差 0.4 mm，在 S005 容差内。
  const near = await banded(600.4, 40);
  const narrow = { ...skirt, count: 5, p: 24 };
  narrow.waist = dimensions(narrow).waist;
  const fits = checkBands(
    engine,
    near.records.border,
    near.tiles.border,
    bands(narrow, "mamian"),
  ).map((d) => d.fit);
  expect(fits).toEqual([20, 20]);
  const fitted = { ...narrow, kneeHeight: 20, hemHeight: 20 };
  expect(
    checkBands(
      engine,
      near.records.border,
      near.tiles.border,
      bands(fitted, "mamian"),
    ),
  ).toEqual([]);
  expect(checkSkirt(fitted)).toEqual([]);
  // 155 × 56：底襕一段的理想带高 130.06 mm，取上限 130 mm 比两段的 65.03 mm 更接近 105 mm。
  const tall = await banded(155, 56);
  expect(
    checkBands(
      engine,
      tall.records.border,
      tall.tiles.border,
      bands(skirt, "mamian"),
    ).map((d) => d.fit),
  ).toEqual([65.03, 130]);
});
