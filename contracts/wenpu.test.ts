import { expect, it } from "vitest";
import derived from "./fixtures/wenpu/derived.json" with { type: "json" };
import sample from "./fixtures/wenpu/minimal-raster.json" with { type: "json" };
import { schemas, validateWenpu } from "./index";

it("位图必须声明原图像素尺寸", () => {
  const { kind, href } = sample.motifs.diamond;
  expect(
    validateWenpu({ ...sample, motifs: { diamond: { kind, href } } }),
  ).toBe(false);
});

it.each([
  { op: "transform_item", layer: "main", index: 0 },
  { op: "transform_item", layer: "main", index: 0, extra: true },
  { op: "set_layer", layer: "main" },
  { op: "unknown" },
  { op: "set_group", layer: "main" },
])("拒绝无效操作 %j", (op) => {
  const provenance = { ...sample.provenance, ops: [op] };
  expect(validateWenpu({ ...sample, provenance })).toBe(false);
});

it.each([
  "/files/cells/diamond.png",
  "../diamond.png",
  "data:image/png;base64,AAAA",
])("接受图片地址 %s", (href) => {
  const diamond = { ...sample.motifs.diamond, href };
  expect(validateWenpu({ ...sample, motifs: { diamond } })).toBe(true);
});

it.each(["https://example.org/a.png", "//example.org/a.png"])(
  "拒绝外站图片 %s",
  (href) => {
    const diamond = { ...sample.motifs.diamond, href };
    expect(validateWenpu({ ...sample, motifs: { diamond } })).toBe(false);
  },
);

it("派生纹谱示例覆盖每种操作，且每条操作只归属一个步骤", () => {
  const { ops, ai, human } = derived.provenance;
  const names = schemas.wenpu.$defs.op.oneOf.map(
    (branch) => branch.properties.op.const,
  );
  expect(new Set(ops.map(({ op }) => op))).toEqual(new Set(names));
  const coverage = ops.map(() => 0);
  for (const {
    ops: [from, to],
  } of [...ai, ...human]) {
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThan(from);
    expect(to).toBeLessThanOrEqual(ops.length);
    for (let i = from; i < to; i++) coverage[i]++;
  }
  expect(coverage).toEqual(ops.map(() => 1));
});
