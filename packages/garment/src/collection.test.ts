import { expect, it } from "vitest";
import generators from "../../../contracts/fixtures/wenpu/generators.json";
import rosette from "../../../contracts/fixtures/wenpu/frieze-rosette.json";
import * as wenpu from "../../wenpu/src/index";
import { coordinate } from "./collection";
import type { PatternEngine } from "./derive";
import { palettes } from "./palettes";

const engine: PatternEngine = wenpu;

it("换色清空原色名并重置近似标记，色号多于配色时提示", async () => {
  const named = {
    ...rosette,
    palette: rosette.palette.map((c) => ({ ...c, name: "黑色", approx: true })),
  };
  const { records } = await coordinate(engine, named, palettes[0]);
  for (const record of Object.values(records))
    for (const color of record.palette)
      expect([color.name, color.approx]).toEqual([null, false]);
  const extra = ["#111111", "#222222", "#333333"].map((hex, i) => ({
    id: `extra${i}`,
    hex,
  }));
  for (const input of [
    { ...rosette, palette: [...rosette.palette, ...extra] },
    { ...generators, palette: [...generators.palette, ...extra] },
  ]) {
    const result = await coordinate(engine, input, palettes[0]);
    expect(result.warnings.join()).toContain("部分图层会同色");
    // 有底色层时底色取配方第一色；没有时第一色是布底。其余色号都不取它。
    const base = palettes[0].base.toUpperCase();
    const fill = result.records.main.layers.find((l) => l.type === "fill");
    const background = fill?.type === "fill" ? fill.color : undefined;
    const inks = result.records.main.palette.filter((c) => c.id !== background);
    expect(inks.map((c) => c.hex)).not.toContain(base);
  }
});
