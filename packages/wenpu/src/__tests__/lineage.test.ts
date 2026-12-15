import { expect, it } from "vitest";
import analysis from "../../../../contracts/fixtures/analysis/met-69767.json" with {
  type: "json",
};
import derived from "../../../../contracts/fixtures/wenpu/derived.json" with {
  type: "json",
};
import generators from "../../../../contracts/fixtures/wenpu/generators.json" with {
  type: "json",
};
import multi from "../../../../contracts/fixtures/wenpu/multi-layer.json" with {
  type: "json",
};
import { applyOps, check, diff, lineage, parse, type Op } from "../index.ts";

const start = parse(generators);
const draft = parse(analysis.wenpu_draft);

it("配套时三个色号连同色名和近似标记一起修改，只算换色三处", () => {
  const origin = parse({
    ...draft,
    palette: draft.palette.map((c) => ({ ...c, name: "旧色名", approx: true })),
  });
  const next = applyOps(
    origin,
    origin.palette.map(({ id }, i) => ({
      op: "set_color",
      color: id,
      hex: ["#123456", "#789ABC", "#DEF012"][i],
      name: null,
      approx: false,
    })),
    { actor: "human" },
  );
  const { inherited, changed, summaryText } = lineage(origin, next);
  expect(inherited.map((g) => g.category)).toEqual([
    "group",
    "cell",
    "motif",
    "source",
  ]);
  expect(changed).toEqual([
    {
      category: "palette",
      count: 3,
      text: "换色 3 处",
      changes: diff(origin, next).filter((c) => c.path.startsWith("/palette/")),
    },
  ]);
  expect(changed[0].changes).toHaveLength(9);
  expect(summaryText).toContain("换色 3 处");
});

it("按编号保留群、单元与未改母题，区分换群、换母题、增删图层和工艺", () => {
  const origin = parse(multi);
  const next = applyOps(
    origin,
    [
      { op: "remove_layer", layer: "ground" },
      {
        op: "add_layer",
        def: { type: "fill", id: "veil", color: "paper", opacity: 0.1 },
      },
      { op: "set_group", layer: "main", group: "p2" },
      { op: "set_div", layer: "diaper", div: [2, 2] },
      { op: "replace_motif", motif: "fret", def: start.motifs.flower },
      { op: "set_craft", craft: { process: "digital", dpi: 300 } },
    ],
    { actor: "human" },
  );
  const { inherited, changed } = lineage(origin, next);
  expect(inherited.map((g) => [g.category, g.ids])).toEqual([
    ["group", ["diaper"]],
    ["cell", ["main"]],
    ["motif", ["kite"]],
    ["palette", ["paper", "ink"]],
  ]);
  expect(changed.map((c) => [c.category, c.count])).toEqual([
    ["group", 1],
    ["motif", 1],
    ["cell", 1],
    ["layer", 2],
    ["craft", 1],
  ]);
  expect(changed[0].text).toContain("p1 → p2");
  expect(changed[3].text).toBe("移除 1 个图层、新增 1 个图层");
  expect(changed[1].changes.map((c) => c.path)).toContain(
    "/motifs/fret/params/n",
  );
});

it("保留 JSON 指针的转义，参数按键归类，覆盖同一键只看最终值", () => {
  const motif = "云~/角";
  const origin = applyOps(start, [
    { op: "replace_motif", motif, def: start.motifs.flower },
  ]);
  const next = applyOps(origin, [
    { op: "set_gen_param", motif, params: { n: 12, layers: 3 } },
    { op: "set_gen_param", motif, params: { n: 10 } },
    { op: "set_gen_param", motif: "flower", params: { n: 6 } },
  ]);
  const { inherited, changed } = lineage(origin, next);
  expect(inherited.find((g) => g.category === "motif")?.ids).toEqual(["fret"]);
  expect(changed).toMatchObject([{ category: "params", count: 3 }]);
  expect(changed[0].changes).toContainEqual(
    expect.objectContaining({
      path: "/motifs/云~0~1角/params/n",
      before: 8,
      after: 10,
    }),
  );
});

it("花回与等分同比变化时保留实际单元，带心变化则不保留", () => {
  const next = applyOps(start, [
    { op: "set_repeat", w: 160, h: 240 },
    { op: "set_div", layer: "main", div: [2, 3] },
    { op: "remove_item", layer: "main", index: 0 },
  ]);
  const report = lineage(start, next);
  expect(report.inherited.find((g) => g.category === "cell")?.text).toBe(
    "80 × 80 毫米单元",
  );
  expect(report.changed.map((c) => [c.category, c.count])).toEqual([
    ["cell", 1],
    ["repeat", 1],
    ["item", 1],
  ]);
  const stagger = applyOps(next, [
    { op: "set_group", layer: "main", group: "cm" },
  ]);
  expect(lineage(next, stagger).inherited.map((g) => g.category)).not.toContain(
    "cell",
  );
  const explicit = applyOps(stagger, [
    { op: "set_centered", layer: "main", centered: true },
  ]);
  expect(lineage(stagger, explicit).changed).toEqual([]);
});

it("25.4 毫米改为 76.2 毫米三等分时，宽高的舍入误差不影响单元继承", () => {
  const origin = applyOps(start, [{ op: "set_repeat", w: 25.4, h: 25.4 }], {
    actor: "human",
  });
  const next = applyOps(
    origin,
    [
      { op: "set_repeat", w: 76.2, h: 76.2 },
      { op: "set_div", layer: "main", div: [3, 3] },
    ],
    { actor: "human" },
  );
  for (const w of [origin, next])
    expect(check(w).filter((d) => d.level === "error")).toEqual([]);
  expect(lineage(origin, next).inherited).toContainEqual({
    category: "cell",
    ids: ["main"],
    text: "25.4 × 25.4 毫米单元",
  });
  const taller = applyOps(next, [{ op: "set_repeat", w: 76.2, h: 76.20001 }]);
  expect(
    lineage(origin, taller).inherited.map((g) => g.category),
  ).not.toContain("cell");
});

it("只写入缺省值或把颜色改回原值不计改动，仍保留操作历史", () => {
  const next = applyOps(
    start,
    [
      { op: "set_div", layer: "main", div: [1, 1] },
      { op: "set_centered", layer: "main", centered: false },
      { op: "set_layer", layer: "main", opacity: 1 },
      {
        op: "transform_item",
        layer: "main",
        index: 0,
        rotate: 0,
        mirror: false,
      },
      { op: "set_color", color: "ink", hex: "#223344" },
      {
        op: "set_color",
        color: "ink",
        hex: "#233D39",
        name: null,
        approx: false,
      },
    ],
    { actor: "human" },
  );
  const report = lineage(start, next);
  expect(report.changed).toEqual([]);
  expect(report.steps).toHaveLength(1);
  expect(report.summaryText).toContain("纹谱内容未改动");
  expect(diff(start, next).length).toBeGreaterThan(0);
});

it("色名标注、增删色卡项和重排与色值变化分开计算", () => {
  const next = applyOps(draft, [
    {
      op: "swap_palette",
      palette: [
        { ...draft.palette[2], name: "绛红" },
        draft.palette[0],
        { id: "paper", hex: "#FFEEDD" },
      ],
    },
  ]);
  const { inherited, changed } = lineage(draft, next);
  expect(inherited.find((g) => g.category === "palette")?.ids).toEqual([
    "c3",
    "c1",
  ]);
  expect(changed).toMatchObject([{ category: "palette", count: 4 }]);
  expect(changed[0].text).not.toContain("换色");
});

it("两层换群归为一类，调序按编号匹配，摘要省略的类别保留在明细", () => {
  const origin = parse(multi);
  const next = applyOps(origin, [
    { op: "reorder_layer", layer: "main", index: 1 },
    { op: "set_group", layer: "main", group: "p2" },
    { op: "set_group", layer: "diaper", group: "p4g" },
    { op: "set_color", color: "paper", hex: "#123456" },
    { op: "set_gen_param", motif: "fret", params: { turns: 3 } },
    { op: "set_craft", craft: { process: "digital" } },
  ]);
  const { changed, inherited, summaryText } = lineage(origin, next);
  expect(changed.map((c) => c.category)).toEqual([
    "group",
    "params",
    "palette",
    "layer",
    "craft",
  ]);
  expect(changed[0]).toMatchObject({ count: 2, text: "换群 2 处" });
  expect(changed[3].text).toBe("调整图层顺序");
  expect(inherited.find((g) => g.category === "cell")?.ids).toEqual([
    "main",
    "diaper",
  ]);
  expect(summaryText).toContain("另有 1 类改动");
});

const color: Op = { op: "set_color", color: "ink", hex: "#113355" };
const resize: Op = { op: "transform_item", layer: "main", index: 0, size: 24 };

it("AI 与人工交错时按时刻排序，相邻同类人工微调合并，保留模型、备注和原操作区间", () => {
  let w = applyOps(start, [], {
    actor: "ai",
    model: "draft",
    note: "生成草稿",
  });
  w = applyOps(w, [color], {
    actor: "human",
    note: "试色",
    at: "2026-12-17T01:00:00Z",
  });
  w = applyOps(w, [color], {
    actor: "human",
    note: "确认",
    at: "2026-12-17T01:00:05Z",
  });
  w = applyOps(w, [color], {
    actor: "ai",
    model: "v1",
    at: "2026-12-17T01:00:05Z",
  });
  w = applyOps(w, [color], {
    actor: "ai",
    model: "v2",
    at: "2026-12-17T01:01:00Z",
  });
  w = applyOps(w, [color], { actor: "human" });
  w = applyOps(w, [resize], { actor: "human" });
  w = applyOps(w, [resize], { actor: "human" });
  const before = structuredClone(w);
  const { steps } = lineage(start, w);
  expect(steps.map((s) => [s.actor, s.model, s.count, s.ops])).toEqual([
    ["ai", "draft", 1, null],
    ["human", null, 2, [0, 2]],
    ["ai", "v1", 1, [2, 3]],
    ["ai", "v2", 1, [3, 4]],
    ["human", null, 1, [4, 5]],
    ["human", null, 2, [5, 7]],
  ]);
  expect(steps[1]).toMatchObject({
    action: "换色 2 次",
    note: "试色、确认",
    at: "2026-12-17T01:00:00Z",
  });
  expect(w).toEqual(before);
  expect(lineage(start, w).steps).toEqual(steps);
});

it("时间戳优先于各自数组中的顺序，没有时间的记录保持日志位置", () => {
  let w = applyOps(start, [resize], {
    actor: "human",
    at: "2026-12-17T01:02:00Z",
  });
  w = applyOps(w, [color], {
    actor: "ai",
    model: "m",
    at: "2026-12-17T01:01:00Z",
  });
  w = applyOps(w, [resize], { actor: "human" });
  w = applyOps(w, [color], { actor: "human", at: "2026-12-17T01:00:00Z" });
  expect(lineage(start, w).steps.map((s) => s.ops)).toEqual([
    [3, 4],
    [1, 2],
    [2, 3],
    [0, 1],
  ]);
});

it("只读当前纹谱的完整日志，跨未登记操作、混合批次或无操作的步骤不合并", () => {
  const origin = parse(derived);
  let w = applyOps(origin, [color], { actor: "human" });
  w = applyOps(w, [resize]);
  w = applyOps(w, [color], { actor: "human" });
  w = applyOps(w, [resize, color], { actor: "human" });
  w = applyOps(w, [color], { actor: "human" });
  w = applyOps(w, [], { actor: "human", note: "人工复核" });
  w = applyOps(w, [color], { actor: "human" });
  expect(lineage(origin, w).steps.map((s) => s.ops)).toEqual([
    [0, 9],
    [9, 18],
    [18, 19],
    [20, 21],
    [21, 23],
    [23, 24],
    null,
    [24, 25],
  ]);
});

it("无原谱时保留解纹草稿的馆藏署名，不推断创作方式", () => {
  const { sources, summaryText, inherited, changed } = lineage(null, draft);
  expect(sources).toEqual(analysis.wenpu_draft.sources);
  expect(sources[0].id).toBe("met:69767");
  expect(summaryText).toContain("未提供原谱，无法比较继承与改动");
  expect(summaryText).not.toContain("从零创作");
  expect(summaryText).toContain(sources[0].id);
  expect(inherited).toEqual([]);
  expect(changed).toEqual([]);
});

it("不论是否登记父谱编号，未提供原谱时只说明无法比较并保留步骤", () => {
  const next = applyOps(start, [color], {
    actor: "ai",
    model: "example-model",
  });
  expect(lineage(null, next)).toMatchObject({
    inherited: [],
    changed: [],
    sources: [],
    steps: [{ actor: "ai", model: "example-model" }],
    summaryText: expect.stringContaining("未提供原谱，无法比较继承与改动"),
  });
  const restored = lineage(null, parse(derived));
  expect(restored.summaryText).toContain("未提供原谱，无法比较继承与改动");
  expect(restored.sources).toEqual(derived.sources);
  expect(restored.steps.map((s) => s.actor)).toEqual(["ai", "human"]);
});

it("原谱与当前谱署名去重并合并用途，持有方或许可改变时两份都保留", () => {
  const s = draft.sources[0];
  const current = applyOps(draft, [
    { op: "add_source", source: { ...s, used_for: ["palette"] } },
  ]);
  const { sources, inherited } = lineage(draft, current);
  expect(sources).toHaveLength(1);
  expect(sources[0].used_for).toEqual(["palette", "motif", "structure"]);
  expect(current.sources[0].used_for).toEqual(["palette"]);
  expect(inherited.find((g) => g.category === "source")?.ids).toEqual([s.id]);
  for (const update of [
    { holder: "另一机构" },
    { license: "CC BY 4.0" },
    { license: undefined },
  ]) {
    const source = { ...s, ...update };
    const next = applyOps(draft, [{ op: "add_source", source }]);
    const report = lineage(draft, next);
    expect(report.sources).toEqual([source, s]);
    expect(report.inherited.map((g) => g.category)).not.toContain("source");
  }
});

it("解纹示例派生蓝地团花，卡片保留位图与馆藏署名，换色按最终色值统计", () => {
  const origin = parse(analysis.wenpu_draft);
  const next = applyOps(
    {
      ...origin,
      id: "wp_medallion",
      name: "蓝地团花",
      provenance: { ...origin.provenance, parent: origin.id },
    },
    [
      {
        op: "add_layer",
        index: 0,
        def: { type: "fill", id: "ground", color: "c1" },
      },
      { op: "transform_item", layer: "main", index: 0, size: 22.4 },
    ],
    {
      actor: "ai",
      at: "2026-12-17T01:00:00Z",
      model: "example-model",
      note: "缩小位图，露出底色",
    },
  );
  const preview = applyOps(
    next,
    [{ op: "set_color", color: "c1", hex: "#19334C" }],
    { actor: "human", at: "2026-12-17T01:01:00Z", note: "试深蓝" },
  );
  const current = applyOps(
    preview,
    [{ op: "set_color", color: "c1", hex: "#153651" }],
    { actor: "human", at: "2026-12-17T01:01:05Z", note: "确认底色" },
  );
  expect(check(current).filter((d) => d.level === "error")).toEqual([]);
  expect(lineage(origin, current)).toMatchSnapshot();
});
