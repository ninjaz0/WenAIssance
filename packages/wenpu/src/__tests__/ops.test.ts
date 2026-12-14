import { expect, it } from "vitest";
import start from "../../../../contracts/fixtures/wenpu/generators.json" with {
  type: "json",
};
import derived from "../../../../contracts/fixtures/wenpu/derived.json" with {
  type: "json",
};
import { applyOps, OpError, parse } from "../index.ts";
import type { Op, Wenpu } from "../types.ts";

it("新建派生稿后分两批回放全部 17 种操作，连同历史与样例完全一致", () => {
  const w = parse(start);
  const {
    id,
    name,
    provenance: { ops, ai, human },
  } = parse(derived);
  const draft: Wenpu = {
    ...w,
    id,
    name,
    provenance: { ...w.provenance, parent: w.id },
  };
  const mid = applyOps(draft, ops.slice(0, 9), { actor: "ai", ...ai[0] });
  const end = applyOps(mid, ops.slice(9), { actor: "human", ...human[0] });
  expect(new Set(ops.map((o) => o.op)).size).toBe(17);
  expect(end).toStrictEqual(derived);
  expect(draft.provenance.ops).toEqual([]);
  expect(w.repeat.w).toBe(80);
});
const layer = "main";
const invalid: Op[] = [
  { op: "set_group", layer, group: "C2" },
  { op: "set_layer", layer, color: "ink" },
  { op: "set_layer", layer },
  { op: "set_repeat", w: 0, h: 1 },
  { op: "remove_layer", layer: "missing" },
  { op: "remove_layer", layer },
  { op: "remove_item", layer, index: 2 },
  { op: "reorder_layer", layer, index: 1 },
  { op: "transform_item", layer, index: 0 },
  { op: "set_gen_param", motif: "missing", params: {} },
  {
    op: "add_item",
    layer,
    index: 3,
    item: { motif: "x", at: [0, 0], size: 10 },
  },
];
it.each(invalid)("拒绝 $op 的非法参数或结果，整批回滚", (op) => {
  const w = parse(start),
    copy = structuredClone(w);
  try {
    applyOps(w, [{ op: "set_repeat", w: 100, h: 100 }, op]);
    expect.fail("应抛出异常");
  } catch (e) {
    expect(e).toBeInstanceOf(OpError);
    expect(e).toMatchObject({ op, index: 1 });
  }
  expect(w).toEqual(copy);
});
it("底色层不可设置群、等分、带心或实例", () => {
  const w = applyOps(parse(start), [
    { op: "add_layer", def: { type: "fill", color: "ink", id: "g" } },
  ]);
  for (const op of [
    { op: "set_group", layer: "g", group: "p1" },
    { op: "set_div", layer: "g", div: [2, 2] },
    { op: "set_centered", layer: "g", centered: true },
    { op: "remove_item", layer: "g", index: 0 },
  ] satisfies Op[])
    expect(() => applyOps(w, [op])).toThrow(/底色/);
});
it("AI 必须指定模型，无操作的步骤省略区间，人工步骤忽略模型", () => {
  const w = parse(start);
  expect(() =>
    applyOps(w, [{ op: "set_repeat", w: 1, h: 1 }], { actor: "ai" }),
  ).toThrow(/模型/);
  expect(
    applyOps(w, [], { actor: "human", model: "x", note: "核对" }).provenance
      .human,
  ).toEqual([{ note: "核对" }]);
});
it("校验异常包含 JSON 指针和中文", () => {
  expect(() => parse({ ...start, repeat: { w: -1, h: 10 } })).toThrow(
    /\/repeat\/w.*数值/,
  );
});
it("整批结束再校验层数，错误定位到最后一次清空图层的操作", () => {
  const w = parse(start);
  const replace: Op[] = [
    { op: "remove_layer", layer: "main" },
    { op: "add_layer", def: { id: "g", type: "fill", color: "ink" } },
  ];
  expect(applyOps(w, replace).layers[0].id).toBe("g");
  try {
    applyOps(w, [replace[0], { op: "set_repeat", w: 100, h: 100 }]);
    expect.fail("应抛错");
  } catch (error) {
    expect(error).toMatchObject({ index: 0, op: replace[0] });
  }
});
