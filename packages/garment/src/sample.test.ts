import { expect, it } from "vitest";
import { createValidator, schemas } from "../../../contracts/index";
import design from "../../../docs/contract-drafts/design.schema.json";
import outfit from "../../../docs/contract-drafts/outfit.schema.json";
import tiles from "../../../data/garments/tiles.json";
import { skirt, scarfSection, silk, drape } from "./pleat";
import { snapshot, restore } from "./sample";
import { matching, layout } from "./layout";
import { palettes } from "./palettes";

const validator = createValidator().addSchema([
  ...Object.values(schemas),
  outfit,
]);
const validate = validator.compile(design);
for (const scarf of [false, true]) {
  it(`${scarf ? "方巾" : "马面裙"}各配色均可按契约保存及回读`, () => {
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
      const data = snapshot(sample, "2026-12-14T08:00:00Z", "ds_demo");
      expect(validate(data), validator.errorsText(validate.errors)).toBe(true);
      expect(restore(JSON.parse(JSON.stringify(data)))).toEqual(sample);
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
it("回读拒绝越界的样衣参数", () => {
  const data = snapshot(
    {
      params: { ...skirt, count: 100000 },
      scarf: false,
      color: 0,
      repeat: 80,
      open: 100,
    },
    "2026-12-14T08:00:00Z",
    "ds_demo",
  );
  expect(restore(data)).toBeUndefined();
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
