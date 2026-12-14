import { expect, it } from "vitest";
import rosette from "../../../contracts/fixtures/wenpu/frieze-rosette.json";
import multi from "../../../contracts/fixtures/wenpu/multi-layer.json";
import * as wenpu from "../../wenpu/src/index";
import { coordinate } from "./collection";
import type { PatternEngine } from "./derive";
import { checkBands } from "./fit";
import { bands } from "./layout";
import { palettes } from "./palettes";
import { skirt } from "./pleat";

const engine: PatternEngine = wenpu;

it("S005：横襕和方巾边饰按带高折算边长，采用建议带高后通过", async () => {
  const { records, tiles } = await coordinate(engine, rosette, palettes[0]);
  const check = (params = skirt, scarf = false) =>
    checkBands(engine, records.border, tiles.border, bands(params, scarf));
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
    checkBands(engine, records.border, tiles.border, bands(skirt, false)),
  ).toEqual([]);
});
