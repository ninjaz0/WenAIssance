import { styleIds, styles } from "./styles";
import { expect, it } from "vitest";
import { createValidator, schemas } from "../../../contracts/index";
import derived from "../../../contracts/fixtures/wenpu/derived.json";
import multi from "../../../contracts/fixtures/wenpu/multi-layer.json";
import rosette from "../../../contracts/fixtures/wenpu/frieze-rosette.json";
import generators from "../../../contracts/fixtures/wenpu/generators.json";
import raster from "../../../contracts/fixtures/wenpu/minimal-raster.json";
import design from "../../../docs/contract-drafts/design.schema.json";
import demo from "../../../docs/contract-drafts/fixtures/design/demo.json";
import outfit from "../../../docs/contract-drafts/outfit.schema.json";
import tiles from "../../../data/garments/tiles.json";
import * as wenpu from "../../wenpu/src/index";
import { coordinate } from "./collection";
import type { PatternEngine } from "./derive";
import {
  skirt,
  scarfSection,
  silk,
  drape,
  accordionSection,
  shawlSection,
} from "./pleat";
import { mergeSources, restore, snapshot, type Restored } from "./sample";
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
function ok(result: Restored) {
  if (!result.ok) throw Error(result.reason);
  return result;
}
function reason(result: Restored) {
  if (result.ok) throw Error("这份记录应当无法排布");
  return result.reason;
}
const withAssign = (patch: object) =>
  json({
    ...demo,
    outfit: { ...demo.outfit, assign: { ...demo.outfit.assign, ...patch } },
  });
for (const style of styleIds) {
  it(`${styles[style].name}各配色均可按契约保存及回读`, async () => {
    for (const color of [0, 1, 2]) {
      const sample = {
        params: skirt,
        style,
        color,
        repeat: 75,
        placement: { x: -25, y: 42, rotate: -90 },
        open: 54,
        mapping: { ...matching, ground: matching.inner },
      };
      const data = snapshot(sample, at, "ds_demo");
      expect(validate(data), validator.errorsText(validate.errors)).toBe(true);
      expect(await restore(noEngine, json(data))).toEqual({
        ok: true,
        sample: { ...sample, refs: [], steps: data.steps },
        issues: [],
      });
    }
  });
  it("矢量导出只引用文件内的花回，局部编号不冲突", () => {
    const { svg } = layout(skirt, style, palettes[0], 80, tiles[0], matching);
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const match of svg.matchAll(/(?:href="#|url\(#)([\w-]+)/g))
      expect(ids).toContain(match[1]);
    expect(svg).not.toMatch(/<image|data:|<script/);
  });
}
it("回读说明本页无法复现的方案，仍列出来源和步骤", async () => {
  const many = snapshot(
    {
      params: { ...skirt, count: 100000 },
      style: "mamian",
      color: 0,
      repeat: 80,
      open: 100,
    },
    at,
    "ds_demo",
  );
  expect(reason(await restore(load, json(many)))).toContain("每侧褶数");
  const square = snapshot(
    { params: skirt, style: "scarf" as const, color: 0, repeat: 80, open: 50 },
    at,
    "ds_demo",
  );
  ok(await restore(load, json(square)));
  const wide = {
    ...square,
    outfit: { ...square.outfit, params: { ...silk, side: 900 } },
  };
  expect(reason(await restore(load, json(wide)))).toContain("边长 880 mm");
  // 已读出分区指派时只列被引用的纹谱的来源。
  const unused = await restore(
    load,
    json({ ...wide, wenpus: { ...wide.wenpus, extra: derived } }),
  );
  expect(unused).toMatchObject({ ok: false, refs: [], scope: "used" });
  const corner = {
    ...square,
    outfit: {
      ...square.outfit,
      assign: { ...square.outfit.assign, corner: { slot: "border" } },
    },
  };
  expect(reason(await restore(load, json(corner)))).toContain(
    "角隅须与中心使用同一份纹谱",
  );
  const split = {
    ...demo,
    wenpus: { ...demo.wenpus, hem: generators },
    outfit: {
      ...demo.outfit,
      patterns: { ...demo.outfit.patterns, hem: "hem" },
      assign: { ...demo.outfit.assign, hem_band: { slot: "hem" } },
    },
  };
  expect(reason(await restore(load, json(split)))).toContain(
    "膝襕与底襕须使用同一份纹谱",
  );
  const draft = { ...demo, name: "草稿", outfit: null, wenpus: { derived } };
  expect(await restore(noEngine, json(draft))).toEqual({
    ok: false,
    reason: "设计还没有服装方案",
    name: "草稿",
    refs: derived.sources,
    scope: "record",
    steps: demo.steps,
  });
  expect(await restore(noEngine, null)).toMatchObject({
    ok: false,
    reason: "文件不是设计记录",
  });
});

it("契约示例 design/demo.json 不带 preview 也能回读，按纹谱原有配色展示", async () => {
  expect(validate(demo), validator.errorsText(validate.errors)).toBe(true);
  const { sample, issues } = ok(await restore(load, json(demo)));
  expect(sample).toMatchObject({
    style: "mamian" as const,
    params: skirt,
    color: 0,
    open: 74,
    repeat: 80,
    placement: { x: 0, y: 0, rotate: 0 },
    mapping: { main: "main", ground: "main", border: "main", inner: "main" },
    refs: [],
    steps: demo.steps,
  });
  expect(issues).toEqual([]);
  expect(sample.collection).toMatchObject({
    derived: false,
    origin: demo.wenpus.main,
    changes: { main: [], ground: [], border: [], inner: [] },
  });
});

it("默认变换的等价写法、无效的界面附加项和未引用的纹谱不影响回读", async () => {
  const { sample } = ok(await restore(load, json(demo)));
  for (const variant of [
    withAssign({ pleat_face: { slot: "ground", rotate: 0 } }),
    withAssign({ pleat_inner: { slot: "inner", scale: 1, offset: [0, 0] } }),
    { ...demo, preview: null },
    { ...demo, preview: { color: 99, open: "74", attachments: { a: 1 } } },
    // 未引用的位图纹谱缺少附图也不读取。
    {
      ...demo,
      wenpus: {
        ...demo.wenpus,
        ground: generators,
        border: rosette,
        inner: raster,
      },
    },
  ]) {
    const back = ok(await restore(load, json(variant))).sample;
    expect(back).toMatchObject({
      repeat: sample.repeat,
      placement: sample.placement,
      color: 0,
      open: 74,
      mapping: sample.mapping,
    });
  }
});

it("记录写明的分区变换与本页排布不一致时说明原因", async () => {
  for (const [patch, message] of [
    [{ knee_band: { slot: "border", scale: 2 } }, "膝襕的缩放须为模板值 0.775"],
    [
      { knee_band: { slot: "border", rotate: 90, offset: [15, 0] } },
      "膝襕按模板摆放，不支持旋转或偏移",
    ],
    [
      { skirt_door: { slot: "main", scale: 1 } },
      "裙门按模板摆放主纹，不支持写明缩放",
    ],
    [
      { pleat_face: { slot: "ground", rotate: 45 } },
      "褶里的旋转和偏移须与褶面相同",
    ],
    [
      { pleat_inner: { slot: "inner", scale: 1.5 } },
      "褶里花回宽 120 mm，须与褶面相同（80 mm）",
    ],
    [
      { knee_band: { slot: "border", scale: 0.77501 } },
      "膝襕的缩放须为模板值 0.775，记录为 0.77501",
    ],
    [
      { pleat_face: { slot: "ground", offset: [1] } },
      "褶面的缩放、旋转或偏移不是有效数值",
    ],
    [{ pleat_face: { slot: "ground", scale: 2 } }, "褶面花回宽 160 mm"],
  ] as const)
    expect(reason(await restore(load, withAssign(patch)))).toContain(message);
  const square = json(
    snapshot(
      {
        params: skirt,
        style: "scarf" as const,
        color: 0,
        repeat: 80,
        open: 50,
      },
      at,
      "ds_demo",
    ),
  );
  const turned = json(square);
  Object.assign(turned.outfit.assign, {
    center: { slot: "main", scale: 1.2, rotate: 33, offset: [30, 20] },
  });
  expect(reason(await restore(noEngine, turned))).toContain(
    "方巾中心的缩放须为模板值 4.5，记录为 1.2",
  );
  Object.assign(turned.outfit.assign, { center: { slot: "main", rotate: 33 } });
  expect(reason(await restore(noEngine, turned))).toContain(
    "方巾中心按模板摆放，不支持旋转或偏移",
  );
  // 方巾地纹是印花分区，写明的倍率按花回宽回读。
  Object.assign(square.outfit.assign, {
    ground: { slot: "ground", scale: 1.5 },
  });
  expect(ok(await restore(noEngine, square)).sample.repeat).toBe(120);
});

it("极小倍率也按实际花回宽比较", async () => {
  // 1e8 mm 见方的纹谱：倍率 0.0000008 是 80 mm，0.0000016 是 160 mm。
  const huge = {
    ...generators,
    repeat: { ...generators.repeat, w: 1e8, h: 1e8 },
    layers: generators.layers.map((layer) => ({
      ...layer,
      items: layer.items.map((item) => ({ ...item, size: item.size * 1.25e6 })),
    })),
  };
  const withInner = (scale: number) =>
    json({
      ...demo,
      wenpus: { ...demo.wenpus, huge },
      outfit: {
        ...demo.outfit,
        patterns: { ...demo.outfit.patterns, inner: "huge" },
        assign: {
          ...demo.outfit.assign,
          pleat_inner: { slot: "inner", scale },
        },
      },
    });
  expect(reason(await restore(load, withInner(0.0000016)))).toBe(
    "褶里花回宽 160 mm，须与褶面相同（80 mm）",
  );
  ok(await restore(load, withInner(0.0000008)));
});

it("长宽比超限时写明实际比例，未放置的位图不要求附图", async () => {
  const thin = json(demo);
  thin.wenpus.main.repeat.h = 4;
  expect(reason(await restore(load, thin))).toBe(
    "纹谱「main」的花回长宽比为 20:1，超出演示范围（不超过 16:1）",
  );
  // 刚过上限时多显示几位，不会写成 16:1。
  thin.wenpus.main.repeat.w = 80.005;
  thin.wenpus.main.repeat.h = 5;
  expect(reason(await restore(load, thin))).toBe(
    "纹谱「main」的花回长宽比为 16.001:1，超出演示范围（不超过 16:1）",
  );
  const unplaced = json(demo);
  Object.assign(unplaced.wenpus.main.motifs, {
    diamond: raster.motifs.diamond,
  });
  ok(await restore(load, unplaced));
  const placed = json({ ...demo, wenpus: { main: raster } });
  expect(reason(await restore(load, placed))).toContain("diamond.png");
});

it("草案对空白和换行的判断不依赖正则引擎", () => {
  // JS 与 Python 的 \s、. 含义不同，草案写明字符集合，两端结果一致。
  const valid = (patch: object) => validate(json({ ...demo, ...patch }));
  const ai = (model: string) => ({
    steps: [{ ...demo.steps[0], actor: "ai", model }],
  });
  for (const model of [
    " ",
    "\t\n",
    "\u3000",
    "\u00a0",
    "\u0085",
    "\ufeff",
    "\u001f",
  ])
    expect(valid(ai(model)), JSON.stringify(model)).toBe(false);
  expect(valid(ai("gpt-image-2"))).toBe(true);
  const plan = (patch: object) => ({ outfit: { ...demo.outfit, ...patch } });
  for (const id of ["of_abc\n", "of_a b", "of_"])
    expect(valid(plan({ id })), JSON.stringify(id)).toBe(false);
  for (const template of [
    "mamian\n",
    "garmentcode:a\rb",
    "garmentcode:a\u2028b",
  ])
    expect(valid(plan({ template })), JSON.stringify(template)).toBe(false);
  expect(valid(plan({ template: "garmentcode:skirt_2_panels" }))).toBe(true);
});

it("另存了原谱的记录按派生关系展示来源和换色", async () => {
  // 内置记录由 generators 派生：另存原谱后不走内置捷径，原谱的署名保留下来。
  const square = snapshot(
    { params: skirt, style: "scarf" as const, color: 2, repeat: 80, open: 50 },
    at,
    "ds_demo",
  );
  const credit = {
    id: "own:gen",
    title: "原谱独有来源",
    holder: "甲",
    license: "own",
  };
  const original = { ...generators, sources: [credit] };
  const kept = ok(
    await restore(
      load,
      json({ ...square, wenpus: { ...square.wenpus, original } }),
    ),
  ).sample;
  expect(kept.collection).toMatchObject({
    derived: true,
    origin: { sources: [credit] },
  });
  // 名为 original 的键被当作普通纹谱引用、主纹也不是它派生的：不算派生。
  const other = json({
    ...demo,
    wenpus: { ...demo.wenpus, original: derived },
    outfit: {
      ...demo.outfit,
      patterns: { ...demo.outfit.patterns, border: "original" },
    },
  });
  const plain = ok(await restore(load, other)).sample;
  expect(plain.collection).toMatchObject({
    derived: false,
    origin: { id: generators.id },
  });
});

it("回读对引用的纹谱运行检查，错误写进 issues", async () => {
  const bands = { ...demo, wenpus: { main: rosette } };
  const found = ok(await restore(load, json(bands))).issues;
  expect(found.map((issue) => issue.slice(0, 4))).toEqual(["S005", "S005"]);
  // 采用建议带高后通过。
  const fitted = {
    ...bands,
    outfit: {
      ...demo.outfit,
      params: { ...demo.outfit.params, kneeHeight: 62.61, hemHeight: 102.86 },
    },
  };
  expect(ok(await restore(load, json(fitted))).issues).toEqual([]);
  const missing = json(demo);
  missing.wenpus.main.layers[0].items[0].motif = "absent";
  expect(ok(await restore(load, missing)).issues.join()).toContain("S002");
});

it("导入纹谱的设计按已保存的派生纹谱和分区参数回读", async () => {
  const collection = await coordinate(engine, derived, palettes[2]);
  const sample = {
    params: { ...skirt, kneeHeight: 62.61 },
    style: "mamian" as const,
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
  const back = ok(await restore(load, data));
  expect(back.issues).toEqual([]);
  expect(back.sample).toMatchObject({
    params: sample.params,
    color: 2,
    repeat: 90,
    open: 30,
    placement: sample.placement,
    refs: derived.sources,
  });
  // 保存了原谱，按原谱与各槽位纹谱的差异列出换色，与工作台一致。
  // ground 槽位没有分区引用，不读取也不列换色。
  expect(back.sample.collection).toMatchObject({
    derived: true,
    changes: { ...collection.changes, ground: [] },
  });
  expect(collection.changes.main.length).toBeGreaterThan(0);
  const draw = (s: typeof sample | typeof back.sample) =>
    layout(
      s.params,
      s.style,
      palettes[s.color],
      s.repeat,
      s.collection?.tiles ?? tiles[s.color],
      s.mapping ?? matching,
      s.placement,
    ).svg;
  expect(draw(back.sample)).toBe(draw(sample));
  // 回读用保存的纹谱和 assign，不从原谱重新派生。
  data.wenpus.inner.palette[0].hex = "#000000";
  for (const region of ["pleat_face", "pleat_inner"] as const)
    Object.assign(data.outfit.assign[region], { scale: 60 / 120 });
  const edited = ok(await restore(load, data)).sample;
  expect(edited.repeat).toBe(60);
  // 褶面按映射用 inner 槽位的纹谱。
  expect(edited.mapping?.ground).toBe("inner");
  expect(edited.collection?.records.inner.palette[0].hex).toBe("#000000");
});

it("方巾换用槽位后保存，回读的排布与换色说明不变", async () => {
  const collection = await coordinate(engine, multi, palettes[1]);
  const mapping = {
    main: "border",
    ground: "inner",
    border: "main",
    inner: "ground",
  } as const;
  const sample = {
    params: skirt,
    style: "scarf" as const,
    color: 1,
    repeat: 70,
    open: 20,
    placement: { x: 5, y: -7, rotate: 30 },
    mapping,
    collection,
  };
  const back = ok(
    await restore(load, json(snapshot(sample, at, "ds_scarf"))),
  ).sample;
  // 方巾不画褶里，里纹角色占位为地纹所用的槽位，排布不受影响。
  expect(back.mapping).toEqual({ ...mapping, inner: mapping.ground });
  const draw = (s: typeof sample | typeof back) =>
    layout(
      s.params,
      s.style,
      palettes[s.color],
      s.repeat,
      s.collection?.tiles ?? tiles[s.color],
      s.mapping ?? matching,
      s.placement,
    ).svg;
  expect(draw(back)).toBe(draw(sample));
  expect(back.collection?.changes.border).toEqual(collection.changes.border);
});

it("来源按编号、名称、持有方和许可去重", () => {
  const a = { id: "met:1", title: "缂丝残片", holder: "某馆", license: "CC0" };
  expect(
    mergeSources(
      [a],
      [{ ...a, url: "https://example.org/1" }],
      [{ ...a, license: "CC BY 4.0" }],
    ),
  ).toEqual([a, { ...a, license: "CC BY 4.0" }]);
});

it("快照写入各分区实际使用的缩放", () => {
  const skirtPlan = snapshot(
    { params: skirt, style: "mamian" as const, color: 0, repeat: 60, open: 74 },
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
    { params: skirt, style: "scarf" as const, color: 0, repeat: 60, open: 74 },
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
    "mamian",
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

it("百褶裙在不同开合度下保持展开用幅，首尾闭合", () => {
  for (const t of [0, 0.5, 1])
    for (const open of [0, 0.6, 1]) {
      const row = accordionSection(t, open);
      const end = row[row.length - 1];
      expect(end.x).toBeCloseTo(row[0].x);
      expect(end.z).toBeCloseTo(row[0].z);
      expect(end.u).toBe(styles.pleated.defaults.width);
      for (let i = 1; i < row.length; i++) {
        expect(
          Math.hypot(row[i].x - row[i - 1].x, row[i].z - row[i - 1].z),
        ).toBeCloseTo(row[i].u - row[i - 1].u);
      }
    }
});
it("长披肩两端下垂，绕肩处贯穿整幅布面", () => {
  const middle = shawlSection(0.5);
  expect(middle[0].u).toBe(0);
  expect(middle.at(-1)?.u).toBe(styles.shawl.defaults.width);
  for (const t of [0, 1])
    expect(shawlSection(t).every((p, i) => p.y < middle[i].y)).toBe(true);
});

it("保存并回读面料，忽略外来的未知材质", async () => {
  const input = snapshot(
    {
      params: skirt,
      style: "shawl",
      color: 1,
      repeat: 80,
      open: 74,
      material: "brocade",
    },
    at,
    "ds_cloth",
  );
  expect(ok(await restore(noEngine, json(input))).sample.material).toBe(
    "brocade",
  );
  expect(
    ok(
      await restore(noEngine, {
        ...input,
        preview: { ...input.preview, material: "invalid" },
      }),
    ).sample.material,
  ).toBeUndefined();
});

it("另存设计保留标题、作者说明、旧步骤和设计级来源", async () => {
  const data = snapshot(
    {
      params: skirt,
      style: "mamian",
      open: 75,
      color: 1,
      repeat: 85,
      name: "山色",
      description: "取青作底",
      refs: [
        { id: "own:test", title: "自绘样稿", holder: "创作者", license: "own" },
      ],
    },
    at,
    "ds_local",
  );
  const first = ok(await restore(noEngine, json(data), true));
  expect(first.sample).toMatchObject({ name: "山色", description: "取青作底" });
  const next = snapshot(first.sample, at, "ds_local2");
  expect(next.source.refs).toEqual(data.source.refs);
  expect(next.steps).toEqual([...data.steps, ...data.steps]);
  expect(validate(next), validator.errorsText(validate.errors)).toBe(true);
});
it("继续编辑补齐未分配的纹样槽位", async () => {
  const collection = await coordinate(engine, multi, palettes[0]);
  const data = snapshot(
    {
      params: skirt,
      style: "scarf",
      color: 0,
      open: 60,
      repeat: 80,
      collection,
      mapping: { ...matching, main: "ground" },
    },
    at,
    "ds_resume",
  );
  const { sample } = ok(await restore(load, json(data), true));
  expect(sample.collection?.tiles.main.svg).toBe(collection.tiles.main.svg);
  expect(sample.collection?.tiles.inner.svg).toBe(collection.tiles.inner.svg);
  expect(sample.mapping).toEqual({ ...matching, main: "ground" });
});
