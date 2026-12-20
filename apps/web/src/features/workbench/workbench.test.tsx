import { readFile } from "node:fs/promises";
import {
  type Op,
  validateAnalysis,
  validateDesign,
} from "@wenaissance/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import analysis from "../../../../../contracts/fixtures/analysis/met-69767.json";
import {
  applyOps,
  parse,
  toText,
} from "../../../../../packages/wenpu/src/index";
import { renderPixels } from "../../../../../packages/wenpu/src/node-raster";
import {
  createDesign,
  exportDesign,
  updateWenpu,
} from "../../app/design-store";
import { Shell } from "../../app/shell";
import {
  type Command,
  commit,
  type History,
  incompatible,
  locate,
  newLayer,
} from "./editor";
import { region } from "./preview";

const main = exportDesign("demo").wenpus.main;
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function page(id: string) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/workbench/${id}`]}>
      <Shell />
    </MemoryRouter>,
  );
}

it("路由渲染示例、平铺和只读文本，槽位不存在时可返回主纹谱", () => {
  const html = page("demo");
  for (const label of [
    "回纹与团花",
    "无缝预览",
    "图层",
    "基因面板",
    "检查器",
    "纹谱文本",
    "只读",
    "data:image/svg+xml",
  ])
    expect(html).toContain(label);
  expect(html).toContain(toText(main).split("\n")[0]);
  expect(page("demo?slot=absent")).toContain("返回主纹谱");
  expect(page("demo?slot=constructor")).toContain("找不到纹谱槽位");
});
it("按槽位换群、换色、移动并保存，撤销重做同时恢复操作与人工溯源", () => {
  const { id } = createDesign({ main });
  updateWenpu(id, "border", main);
  let history: History = { past: [], future: [] };
  const get = () => exportDesign(id).wenpus.border;
  const run = (op: Command) => {
    history = commit(id, "border", get(), history, op);
  };
  const ops: Op[] = [
    { op: "set_group", layer: "main", group: "p4" },
    { op: "set_color", color: "ink", hex: "#B95C3E" },
    {
      op: "transform_item",
      layer: "main",
      index: 0,
      at: [0.35, 0.5],
      rotate: 30,
      size: 25,
    },
  ];
  ops.forEach(run);
  const after = get();
  expect(after.provenance.ops).toEqual(ops);
  expect(after.provenance.human).toEqual(
    ops.map((_, i) => ({ at: expect.stringMatching(/Z$/), ops: [i, i + 1] })),
  );
  expect(after.layers[0]).toMatchObject({
    group: "p4",
    items: expect.arrayContaining([
      expect.objectContaining({ at: [0.35, 0.5], rotate: 30, size: 25 }),
    ]),
  });
  expect(after.palette[1].hex).toBe("#B95C3E");
  const saved = JSON.parse([...storage.values()][0]);
  expect(validateDesign(saved)).toBe(true);
  expect(saved.wenpus).toEqual({ main, border: after });
  expect(page(`${id}?slot=border`)).toContain("#B95C3E");
  run("undo");
  expect(get().provenance.ops).toEqual(ops.slice(0, 2));
  expect(get().provenance.human).toHaveLength(2);
  run("redo");
  expect(get()).toEqual(after);
  run("undo");
  run({ op: "set_div", layer: "main", div: [2, 2] });
  expect(history.future).toEqual([]);
  expect(get().provenance.ops.at(-1)?.op).toBe("set_div");
});

it("群表与 S001 的比例、带心限制一致，检查器显示建议并能定位", () => {
  const layer = main.layers[0];
  if (layer.type !== "wallpaper") throw Error("示例需包含四方连续");
  expect(incompatible(main.repeat, layer, "p4")).toBeUndefined();
  expect(incompatible(main.repeat, layer, "p6m")).toContain("√3");
  expect(
    incompatible(main.repeat, { ...layer, centered: true }, "p4"),
  ).toContain("关闭带心");
  const invalid = applyOps(main, [
    { op: "set_group", layer: layer.id, group: "p4" },
    { op: "set_div", layer: layer.id, div: [2, 1] },
  ]);
  const html = page(createDesign({ main: invalid }).id);
  expect(html).toContain("S001");
  expect(html).toContain("需要正方形单元");
  expect(html).toContain("建议值 160");
  expect(locate(invalid, "/repeat/w")).toEqual({});
  expect(locate(invalid, "/layers/0/items/1/at")).toEqual({
    layer: 0,
    item: 1,
  });
  expect(locate(invalid, "/motifs/flower/gen")).toEqual({ layer: 0, item: 0 });
});
it.each(["wallpaper", "frieze", "rosette", "fill"] as const)(
  "可增删和隐藏 %s 图层",
  (type) => {
    const add = newLayer(main, type);
    const w = applyOps(main, [
      add,
      { op: "set_layer", layer: add.def.id, opacity: 0 },
    ]);
    expect(w.layers.find((l) => l.id === add.def.id)?.opacity).toBe(0);
    expect(region(w)).toContain('opacity="0"');
    expect(
      applyOps(w, [{ op: "remove_layer", layer: add.def.id }]).layers,
    ).toEqual(main.layers);
  },
);
it.each([
  ["rosette", "花瓣数"],
  ["meander", "回折次数"],
  ["wan", "第一折长度"],
  ["tortoise", "中心装饰"],
])("显示 %s 生成器参数", (gen, label) => {
  const w = applyOps(main, [
    {
      op: "replace_motif",
      motif: "flower",
      def: { kind: "gen", gen, params: {}, fills: ["ink"] },
    },
  ]);
  expect(page(createDesign({ main: w }).id)).toContain(label);
});
it("从 A 的 met-69767 草稿创建设计，工作台的 2×2 花回逐像素重复，接缝无透明线", async () => {
  if (!validateAnalysis(analysis)) throw Error("解纹示例无效");
  const main = parse(analysis.wenpu_draft);
  const design = createDesign({
    source: {
      image: null,
      analysis,
      refs: main.sources,
    },
    main,
  });
  const html = page(design.id);
  expect(html).toContain(main.name);
  expect(html).toContain("无缝预览");
  const svg = region(exportDesign(design.id).wenpus.main);
  const cell = await readFile(
    new URL(
      "../../../../../contracts/fixtures/analysis/met-69767-cell.png",
      import.meta.url,
    ),
  );
  const { pixels, width, height } = await renderPixels(
    svg,
    101.6,
    async (href) => {
      expect(href).toBe("met-69767-cell.png");
      return new Blob([new Uint8Array(cell)], { type: "image/png" });
    },
  );
  expect([width, height]).toEqual([560, 400]);
  const row = width * 4;
  const colors = new Set<number>();
  for (let y = 0; y < height; y++) {
    const start = (y % (height / 2)) * row;
    const ref = pixels.subarray(start, start + row / 2);
    for (const offset of [y * row, y * row + row / 2]) {
      expect(
        Buffer.from(pixels.subarray(offset, offset + row / 2)).equals(ref),
      ).toBe(true);
    }
  }
  for (let i = 0; i < pixels.length; i += 4) colors.add(pixels[i]);
  expect(colors.size).toBeGreaterThan(1);
  expect(pixels.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
});

it("着纹生成的两组内部槽位不出现在编辑器和着纹入口，手写链接也不能编辑", () => {
  const { id } = createDesign({ main });
  updateWenpu(id, "border", main);
  const reserved = ["fitA_main", "fitB_original"];
  for (const key of reserved) updateWenpu(id, key, main);
  const html = page(id);
  expect(html).toContain('value="border"');
  for (const key of reserved) {
    expect(html).not.toContain(`value="${key}"`);
    const manual = page(`${id}?slot=${key}`);
    expect(manual).toContain("找不到纹谱槽位");
    expect(manual).not.toContain("基因面板");
    expect(manual).not.toContain("from=workbench");
    expect(manual).toContain(`href="/workbench/${id}"`);
  }
});
