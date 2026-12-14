import { validateDiagnostic } from "@wenaissance/contracts";
import { it, expect } from "vitest";
import { check, parse, applyOps, renderTile } from "../index.ts";
import type {
  Wenpu,
  CheckContext,
  Point,
  PatternLayer,
  Item,
  KbEntry,
} from "../types.ts";
import { sample } from "./sample.ts";

function rules(rule: string, w: Wenpu, ctx?: CheckContext) {
  const all = check(parse(w), ctx);
  for (const d of all)
    expect(validateDiagnostic(d), JSON.stringify(d)).toBe(true);
  return all.filter((d) => d.rule === rule);
}
const item: Item = { motif: "f", at: [0.5, 0.5], size: 12 };
function square(at: Point = [0.5, 0.5], size = 12) {
  const w = sample({
    id: "a",
    type: "wallpaper",
    group: "p1",
    items: [{ ...item, at, size }],
  });
  w.motifs.f = {
    kind: "path",
    viewBox: [0, 0, 10, 10],
    paths: [{ d: "M0 0H10V10H0Z", fill: "black" }],
  };
  return w;
}
function pattern(w: Wenpu) {
  return w.layers[0] as PatternLayer;
}
it("S001 保持经向，带心与比例各自诊断，允许千分之一误差", () => {
  const w = sample({
    id: "a",
    type: "wallpaper",
    group: "p4",
    centered: true,
    div: [2, 1],
    items: [],
  });
  expect(rules("S001", w).map((d) => d.suggest)).toEqual([80, false]);
  pattern(w).centered = false;
  w.repeat.h = 20.02;
  expect(rules("S001", w)).toHaveLength(0);
  const f = sample({
    id: "a",
    type: "frieze",
    group: "p1",
    centered: true,
    items: [],
  });
  expect(rules("S001", f)[0].suggest).toBe(false);
  pattern(f).div = [1, 2];
  expect(rules("S001", f)).toEqual([]);
});
it("S002 检查重复、来源、母题、图层、生成器和颜色，转义指针", () => {
  const w = sample();
  expect(rules("S002", w)).toEqual([]);
  w.motifs["a~/b"] = {
    kind: "gen",
    source: "x",
    gen: "constructor",
    params: {},
    fills: ["missing"],
  };
  pattern(w).items.push({ ...item, motif: "x" }, { ...item, motif: "a~/b" });
  w.palette.push(w.palette[0]);
  w.layers.push({ id: "a", type: "fill", color: "white" });
  const paths = rules("S002", w, { boundEdges: { missing: 100 } }).map(
    (d) => d.path,
  );
  expect(paths).toEqual(
    expect.arrayContaining([
      "/palette/1/id",
      "/layers/1/id",
      "/motifs/a~0~1b/source",
      "/motifs/a~0~1b/gen",
      "/motifs/a~0~1b/fills/0",
      "/layers/0/items/1/motif",
      "/layers/1/color",
      "/layers",
    ]),
  );
  expect(renderTile(w).svg).not.toContain("undefined");
});
it("S003 镜像后的细长矩形即使外接框重合也按真实交集判断", () => {
  const w = sample({
    id: "a",
    type: "wallpaper",
    group: "pm",
    items: [{ ...item, rotate: 45 }],
  });
  expect(rules("S003", w)).toHaveLength(1);
  w.motifs.f = { kind: "raster", href: "x.png", px: [100, 10] };
  expect(rules("S003", w)).toEqual([]);
  pattern(w).items[0].rotate = 0;
  pattern(w).items[0].at = [0.075, 0.5];
  expect(rules("S003", w)).toEqual([]);
  pattern(w).items[0].at = [0.074, 0.5];
  expect(rules("S003", w)).toHaveLength(1);
});
it("S004 合成非底色层，按实际路径、洞和透明度估算，不重复累计", () => {
  const w = square();
  expect(rules("S004", w)).toEqual([]);
  pattern(w).items.push(item);
  pattern(w).opacity = 0.5;
  expect(rules("S004", w)).toHaveLength(1);
  expect(rules("S004", square([0.5, 0.5], 40))).toHaveLength(1);
  const ring = square([0.5, 0.5], 40);
  ring.motifs.f = {
    kind: "path",
    viewBox: [0, 0, 10, 10],
    paths: [{ d: "M0 0h10v10H0z M.1 .1v9.8h9.8V.1z", fill: "black" }],
  };
  expect(rules("S004", ring)[0].message).toContain("增加");
  w.layers = [{ type: "fill", color: "black", id: "b" }];
  expect(rules("S004", w)).toEqual([]);
});
it("S005 按单元建议，极短边至少排一段", () => {
  const w = sample({
    id: "a",
    type: "frieze",
    group: "p11g",
    div: [4, 1],
    items: [item],
  });
  w.repeat.w = 160;
  const test = (a: number) => rules("S005", w, { boundEdges: { a } });
  expect(test(240)).toEqual([]);
  expect(test(250)[0].suggest).toEqual({
    period: 250 / 6,
    repeat: { w: 1000 / 6 },
  });
  expect(test(5)[0].suggest).toEqual({ period: 5, repeat: { w: 20 } });
  w.repeat.w = 166.667;
  expect(test(250)).toEqual([]);
});
it("S006 同一单元按群阶和格点计数，不计跨界副本", () => {
  const w = sample({
    id: "a",
    type: "rosette",
    group: "C1000",
    centered: true,
    items: [{ ...item, at: [0, 0], size: 0.1 }],
  });
  expect(rules("S006", w)).toEqual([]);
  pattern(w).group = "C1001";
  expect(rules("S006", w)).toHaveLength(1);
});
it("C001 用色按覆盖后的色值去重，包括底色，忽略闲置色和位图", () => {
  const w = sample();
  w.craft = { max_colors: 1 };
  w.palette.push({ id: "red", hex: "#FF0000" }, { id: "same", hex: "#FF0000" });
  w.layers.push({ type: "fill", color: "red", id: "b" });
  expect(rules("C001", w)).toHaveLength(1);
  pattern(w).items[0].fills = ["same"];
  expect(rules("C001", w)).toEqual([]);
  w.motifs.f = { kind: "raster", href: "x.png", px: [10, 10] };
  expect(rules("C001", w)).toEqual([]);
});
it("C002 仅圆网检查，按 640 毫米或指定周长建议，防止除零", () => {
  const w = sample();
  w.craft = { process: "rotary" };
  expect(rules("C002", w)).toEqual([]);
  w.repeat.h = 213.33;
  expect(rules("C002", w)).toEqual([]);
  w.repeat.h = 1400;
  expect(rules("C002", w)[0].suggest).toBe(640);
  w.craft.screen_mm = 100;
  expect(rules("C002", w)[0].suggest).toBe(100);
  w.craft.process = "flat";
  expect(rules("C002", w)).toEqual([]);
});
it("C003 按目标 dpi 检测细线、窄缝与生成器，跳过位图", () => {
  const w = square([0.5, 0.5], 10);
  w.craft = { min_line_mm: 0.3, dpi: 254 };
  expect(rules("C003", w)).toEqual([]);
  for (const d of ["M0 0h.2v10H0Z", "M0 0H4V10H0Z M4.2 0H10V10H4.2Z"]) {
    w.motifs.f = {
      kind: "path",
      viewBox: [0, 0, 10, 10],
      paths: [{ d, fill: "black" }],
    };
    expect(rules("C003", w)[0].message).toContain("0.200");
  }
  w.motifs.f = {
    kind: "gen",
    gen: "meander",
    params: { turns: 6 },
    fills: ["black"],
  };
  w.craft.min_line_mm = 0.6;
  expect(rules("C003", w)).toHaveLength(1);
  w.motifs.f = {
    kind: "path",
    viewBox: [0, 0, 10, 10],
    paths: [{ d: "M5 0L10 5L5 10L0 5Z", fill: "black" }],
  };
  w.craft.min_line_mm = 0.3;
  expect(rules("C003", w)).toEqual([]);
  w.motifs.f = { kind: "raster", href: "f.png", px: [20, 10] };
  expect(rules("C003", w)).toEqual([]);
});
it("C004 按每个位图实例给出最大宽度", () => {
  const w = sample();
  w.motifs.f = { kind: "raster", href: "x.png", px: [300, 80] };
  expect(rules("C004", w)).toEqual([]);
  pattern(w).items.push({ ...item, size: 30 });
  expect(rules("C004", w)).toMatchObject([
    { path: "/layers/0/items/1/size", suggest: 25.4 },
  ]);
});
it("K001 自有免链接，其余须有链接和许可", () => {
  const w = sample();
  w.sources = [{ id: "a", title: "样例" }];
  expect(rules("K001", w)).toHaveLength(2);
  w.sources[0].license = "own";
  expect(rules("K001", w)).toEqual([]);
  w.sources[0].license = "CC0";
  expect(rules("K001", w)).toHaveLength(1);
});
it("K002 对其他明确许可提示人工确认", () => {
  const w = sample();
  w.sources = [{ id: "a", title: "样例", license: "CC0" }];
  expect(rules("K002", w)).toEqual([]);
  w.sources[0].license = "CC BY";
  expect(rules("K002", w)).toHaveLength(1);
});
it("K003 仅对核验且含引文和使用提示的条目展示提示", () => {
  const w = sample();
  w.motifs.f.kb = "a";
  const entry: KbEntry = {
    id: "a",
    verified: { status: "verified" },
    citations: ["测试引文"],
    usage_hint: "测试提示",
  };
  for (const patch of [
    { citations: [] },
    { usage_hint: null },
    { verified: { status: "draft" } },
  ])
    expect(rules("K003", w, { kb: [{ ...entry, ...patch }] })).toEqual([]);
  expect(rules("K003", w, { kb: [entry] })).toMatchObject([
    {
      level: "hint",
      suggest: { usage_hint: "测试提示", citations: ["测试引文"] },
    },
  ]);
});
it("K004 合并 AI 和人工步骤，识别漏记、重叠、越界和倒置", () => {
  const w = applyOps(sample(), [
    { op: "set_repeat", w: 30, h: 30 },
    { op: "set_repeat", w: 40, h: 40 },
  ]);
  expect(rules("K004", w)).toHaveLength(2);
  w.provenance.ai = [{ model: "test", ops: [1, 2] }];
  w.provenance.human = [{ ops: [0, 1] }, {}];
  expect(rules("K004", w)).toEqual([]);
  for (const ops of [
    [0, 2],
    [1, 3],
    [1, 0],
  ] as Point[]) {
    w.provenance.human[0].ops = ops;
    expect(rules("K004", w)[0].path).toBe("/provenance/human/0/ops");
  }
});
