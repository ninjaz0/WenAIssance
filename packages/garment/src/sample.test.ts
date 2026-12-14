import { expect, it } from "vitest";
import { createValidator, schemas } from "../../../contracts/index";
import derived from "../../../contracts/fixtures/wenpu/derived.json";
import design from "../../../docs/contract-drafts/design.schema.json";
import demo from "../../../docs/contract-drafts/fixtures/design/demo.json";
import outfit from "../../../docs/contract-drafts/outfit.schema.json";
import tiles from "../../../data/garments/tiles.json";
import * as wenpu from "../../wenpu/src/index";
import { coordinate } from "./collection";
import type { PatternEngine } from "./derive";
import { skirt, scarfSection, silk, drape } from "./pleat";
import { snapshot, restore } from "./sample";
import { matching, layout } from "./layout";
import { palettes } from "./palettes";

const engine: PatternEngine = wenpu;
const load = async () => engine;
// 与内置示例相同的记录不应加载引擎。
const noEngine = async (): Promise<PatternEngine> => {
  throw Error("不应加载引擎");
};
// 契约正式注册后以 contracts 为准，草案只补缺。
const known = new Set(Object.values(schemas).map((schema) => schema.$id));
const validator = createValidator().addSchema([
  ...Object.values(schemas),
  ...[outfit, design].filter((schema) => !known.has(schema.$id)),
]);
const found = validator.getSchema(design.$id);
if (!found) throw Error("缺少 design 契约");
const validate = found;
const at = "2026-12-14T08:00:00Z";
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
for (const scarf of [false, true]) {
  it(`${scarf ? "方巾" : "马面裙"}各配色均可按契约保存及回读`, async () => {
    for (const color of [0, 1, 2]) {
      const sample = {
        params: skirt,
        scarf,
        color,
        repeat: 75,
        placement: { x: -25, y: 42, rotate: -90 },
        open: 54,
        mapping: { ...matching, ground: matching.inner },
      };
      const data = snapshot(sample, at, "ds_demo");
      expect(validate(data), validator.errorsText(validate.errors)).toBe(true);
      expect(await restore(noEngine, json(data))).toEqual({
        ...sample,
        refs: [],
        steps: data.steps,
      });
    }
  });
  it("矢量导出只引用文件内的花回，局部编号不冲突", () => {
    const { svg } = layout(skirt, scarf, palettes[0], 80, tiles[0], matching);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const match of svg.matchAll(/(?:href="#|url\(#)([\w-]+)/g))
      expect(ids).toContain(match[1]);
    expect(svg).not.toMatch(/<image|data:|<script/);
  });
}
it("回读拒绝本页无法复现的方案", async () => {
  const data = snapshot(
    {
      params: { ...skirt, count: 100000 },
      scarf: false,
      color: 0,
      repeat: 80,
      open: 100,
    },
    at,
    "ds_demo",
  );
  expect(await restore(load, data)).toBeUndefined();
  const square = snapshot(
    { params: skirt, scarf: true, color: 0, repeat: 80, open: 50 },
    at,
    "ds_demo",
  );
  expect(await restore(load, json(square))).toBeDefined();
  const wide = {
    ...square,
    outfit: { ...square.outfit, params: { ...silk, side: 900 } },
  };
  expect(await restore(load, json(wide))).toBeUndefined();
  const corner = {
    ...square,
    outfit: {
      ...square.outfit,
      assign: { ...square.outfit.assign, corner: { slot: "border" } },
    },
  };
  expect(await restore(load, json(corner))).toBeUndefined();
});

it("契约示例 design/demo.json 不带 preview 也能回读", async () => {
  expect(validate(demo), validator.errorsText(validate.errors)).toBe(true);
  const sample = await restore(load, json(demo));
  expect(sample).toMatchObject({
    scarf: false,
    params: skirt,
    color: 0,
    open: 74,
    repeat: 80,
    mapping: matching,
    refs: [],
    steps: demo.steps,
  });
  expect(sample?.collection?.origin.id).toBe(demo.wenpus.main.id);
  expect(sample?.collection?.records.border).toEqual(demo.wenpus.main);
});

it("导入纹谱的设计按已保存的派生纹谱和分区参数回读", async () => {
  const collection = await coordinate(engine, derived, palettes[2]);
  const sample = {
    params: { ...skirt, kneeHeight: 62.61 },
    scarf: false,
    color: 2,
    repeat: 90,
    open: 30,
    placement: { x: 2, y: 3, rotate: 45 },
    mapping: { ...matching, ground: "inner" as const },
    collection,
  };
  const data = json(snapshot(sample, at, "ds_import"));
  expect(validate(data), validator.errorsText(validate.errors)).toBe(true);
  expect(data.outfit.id).toBe("of_import");
  const back = await restore(load, data);
  expect(back).toMatchObject({
    params: sample.params,
    color: 2,
    repeat: 90,
    open: 30,
    placement: sample.placement,
    refs: derived.sources,
  });
  if (!back?.collection) throw Error("缺少回读的纹谱");
  const draw = (s: typeof sample | typeof back) =>
    layout(
      s.params,
      s.scarf,
      palettes[s.color],
      s.repeat,
      s.collection?.tiles ?? tiles[s.color],
      s.mapping ?? matching,
      s.placement,
    ).svg;
  expect(draw(back)).toBe(draw(sample));
  // 回读用保存的纹谱和 assign，不从原谱重新派生。
  data.wenpus.inner.palette[0].hex = "#000000";
  for (const region of ["pleat_face", "pleat_inner"] as const)
    Object.assign(data.outfit.assign[region], { scale: 60 / 120 });
  const edited = await restore(load, data);
  expect(edited?.repeat).toBe(60);
  // 褶面按映射用 inner 槽位的纹谱。
  expect(edited?.mapping?.ground).toBe("inner");
  expect(edited?.collection?.records.inner.palette[0].hex).toBe("#000000");
});

it("快照写入各分区实际使用的缩放", () => {
  const skirtPlan = snapshot(
    { params: skirt, scarf: false, color: 0, repeat: 60, open: 74 },
    at,
    "ds_demo",
  ).outfit;
  expect(skirtPlan.id).toBe("of_demo");
  expect(skirtPlan.assign).toMatchObject({
    skirt_door: { slot: "main" },
    pleat_face: { slot: "ground", scale: 0.75 },
    pleat_inner: { slot: "inner", scale: 0.75 },
    knee_band: { slot: "border", scale: 62 / 80 },
    hem_band: { slot: "border", scale: 105 / 80 },
  });
  expect(skirtPlan.assign.skirt_door).not.toHaveProperty("scale");
  const scarfPlan = snapshot(
    { params: skirt, scarf: true, color: 0, repeat: 60, open: 74 },
    at,
    "ds_demo",
  ).outfit;
  expect(scarfPlan.assign).toMatchObject({
    center: { slot: "main", scale: 360 / 80 },
    ground: { slot: "ground", scale: 0.75 },
    border: { slot: "border", scale: 84 / 80 },
    corner: { slot: "main", scale: 84 / 80 },
  });
});
it("摆动固定腰线，方巾横向弧长保持实际边长", () => {
  expect(drape(12, 40, 0, 1)).toEqual({ x: 12, z: 40, lift: 0 });
  for (const t of [0, 0.5, 1]) {
    const row = scarfSection(t);
    let length = 0;
    for (let i = 1; i < row.length; i++)
      length += Math.hypot(row[i].x - row[i - 1].x, row[i].z - row[i - 1].z);
    expect(length).toBeCloseTo(silk.side);
  }
});

it("120 × 80 的纹谱缩放到 90 毫米宽后，底纹与里纹保持 60 毫米高", () => {
  const rectangular = { ...tiles[0].ground, widthMm: 120, heightMm: 80 };
  const { svg, repeatHeight } = layout(
    skirt,
    false,
    palettes[0],
    90,
    { ...tiles[0], ground: rectangular, inner: rectangular },
    matching,
    { x: 2, y: 3, rotate: 45 },
  );
  expect(repeatHeight).toBe(60);
  for (const id of ["face-print", "inner-print"])
    expect(svg).toContain(`id="${id}" width="90" height="60"`);
  expect(svg).toContain('patternTransform="translate(2 3) rotate(45)"');
});
