import { expect, it } from "vitest";
import derived from "../../../contracts/fixtures/wenpu/derived.json";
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
  }
});

it("完全透明的底色层不算底色，线色避开布底", async () => {
  const clear = {
    ...generators,
    palette: [...generators.palette, { id: "clear", hex: "#FFFFFF" }],
    layers: [
      { id: "clear", type: "fill", color: "clear", opacity: 0 },
      ...generators.layers,
    ],
  };
  for (const palette of palettes) {
    const { records } = await coordinate(engine, clear, palette);
    for (const record of Object.values(records)) {
      const inks = record.palette.filter((c) => c.id !== "clear");
      expect(inks.map((c) => c.hex)).not.toContain(palette.base.toUpperCase());
    }
  }
});

it("四个槽位的线色都避开底色层，没有底色层时避开透出的布底", async () => {
  for (const palette of palettes)
    for (const input of [rosette, generators, derived]) {
      const { records } = await coordinate(engine, input, palette);
      for (const record of Object.values(records)) {
        const fill = record.layers.find((l) => l.type === "fill");
        const background = fill?.type === "fill" ? fill.color : undefined;
        const behind = background
          ? record.palette.find((c) => c.id === background)?.hex
          : palette.base.toUpperCase();
        const inks = record.palette.filter((c) => c.id !== background);
        expect(inks.map((c) => c.hex)).not.toContain(behind);
      }
    }
});
