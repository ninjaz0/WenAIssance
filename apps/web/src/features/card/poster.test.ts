import { expect, it } from "vitest";
import derived from "../../../../../contracts/fixtures/wenpu/derived.json";
import generators from "../../../../../contracts/fixtures/wenpu/generators.json";
import tiles from "../../../../../data/garments/tiles.json";
import demo from "../../../../../docs/contract-drafts/fixtures/design/demo.json";
import type { PatternEngine } from "../../../../../packages/garment/src/derive";
import { restore } from "../../../../../packages/garment/src/sample";
import * as wenpu from "../../../../../packages/wenpu/src/index";
import { describe as card } from "./poster";

const engine: PatternEngine = wenpu;

it("设计卡合并设计级来源与所用纹谱的来源，未派生的纹谱列出自身颜色", async () => {
  const other = {
    id: "met:1",
    title: "缂丝残片",
    holder: "某馆",
    license: "CC0",
  };
  const data = {
    ...demo,
    source: { ...demo.source, refs: [other] },
    wenpus: { main: derived },
  };
  const result = await restore(async () => engine, structuredClone(data));
  if (!result.ok) throw Error(result.reason);
  const { sources, colors, slots } = card(result.sample);
  expect(sources).toEqual([other, ...derived.sources]);
  expect(colors).toEqual(derived.palette.map((c) => c.hex.toUpperCase()));
  expect(slots[0]).toBe(`主纹 · ${derived.name}`);
});

it("内置记录另存了原谱时，设计卡列出原谱的署名", async () => {
  const credit = {
    id: "own:gen",
    title: "原谱独有来源",
    holder: "甲",
    license: "own",
  };
  const data = {
    ...demo,
    wenpus: {
      main: tiles[0].main.record,
      original: { ...generators, sources: [credit] },
    },
  };
  const result = await restore(async () => engine, structuredClone(data));
  if (!result.ok) throw Error(result.reason);
  expect(card(result.sample).sources).toEqual([credit]);
});
