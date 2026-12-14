import { it, expect, vi } from "vitest";
import {
  symmetry,
  renderRegion,
  renderTile,
  inlineImages,
  rasterize,
  diff,
  toText,
  applyOps,
  parse,
} from "../index.ts";
import type { Item } from "../types.ts";
import { sample } from "./sample.ts";
import { renderPixels } from "../node-raster.ts";
import { generators } from "../generators/index.ts";
import { apply } from "../symmetry/matrix.ts";
import type { Matrix } from "../symmetry/matrix.ts";

const item: Item = { motif: "f", at: [0.5, 0.5], size: 10 };
function matrices(svg: string) {
  return [...svg.matchAll(/matrix\(([^)]+)\)/g)].map(
    (m) => m[1].split(" ").map(Number) as Matrix,
  );
}

it("等价点以毫米归一化，自动带心且在特殊点去重", () => {
  expect(
    symmetry.equivalents("p1", { w: 40, h: 20, centered: true }, [-10, 25]),
  ).toEqual([
    [30, 5],
    [10, 15],
  ]);
  expect(symmetry.equivalents("pg", { w: 40, h: 20 }, [10, 5])).toEqual([
    [10, 5],
    [30, 15],
  ]);
  expect(symmetry.equivalents("p4m", { w: 20, h: 20 }, [0, 0])).toEqual([
    [0, 0],
  ]);
  expect(
    symmetry.equivalents("cm", { w: 20, h: 20, centered: false }, [0, 0]),
  ).toEqual([
    [0, 0],
    [10, 10],
  ]);
  const cell = { w: 10, h: 10 * Math.sqrt(3) };
  const points = symmetry.equivalents("p6m", cell, [1.73, 5.4]);
  expect(points).toHaveLength(24);
  expect(
    points.every(([x, y]) => x >= 0 && x < cell.w && y >= 0 && y < cell.h),
  ).toBe(true);
  expect(
    symmetry.equivalents("p6m", { ...cell, centered: true }, [1.73, 5.4]),
  ).toEqual(points);
  expect(() => symmetry.parseRosetteGroup("C01")).toThrow();
});
it("按外框中心先镜像再顺时针转，考虑非零 viewBox 偏移", () => {
  const w = sample({
    type: "wallpaper",
    id: "a",
    group: "p1",
    items: [{ ...item, at: [0.25, 0.5], size: 20, rotate: 90, mirror: true }],
  });
  w.motifs.f = {
    kind: "path",
    viewBox: [2, 3, 10, 5],
    paths: [{ d: "M2 3H12V8Z", fill: "black" }],
  };
  const matrix = matrices(renderTile(w).svg)[0];
  const [x, y] = apply(matrix, [2, 3]);
  expect(x).toBeCloseTo(15);
  expect(y).toBeCloseTo(30);
});
it("超大母题跨越三圈邻格，实测所有相交副本均存在", () => {
  const w = sample({
    type: "wallpaper",
    id: "a",
    group: "p1",
    items: [{ ...item, size: 220 }],
  });
  expect(matrices(renderTile(w).svg)).toHaveLength(49);
});
it("带心团花的共享角只画一次，带饰跨顶底依行号错开", () => {
  const rose = sample({
    type: "rosette",
    id: "a",
    group: "C1",
    centered: true,
    div: [2, 2],
    items: [item],
  });
  expect(matrices(renderTile(rose).svg)).toHaveLength(4 + 9);
  const band = sample({
    type: "frieze",
    id: "a",
    group: "p1",
    centered: true,
    div: [1, 2],
    items: [{ ...item, at: [0.25, 0] }],
  });
  const centers = matrices(renderTile(band).svg).map((m) => apply(m, [5, 5]));
  expect(centers).toEqual([
    [10, 0],
    [30, 20],
    [10, 40],
  ]);
  // 带心重叠叠瓦按中心从上到下绘制：奇偶行交替递增，而非先画完所有偶数行。
  const scales = sample({
    type: "wallpaper",
    id: "a",
    group: "p1",
    centered: true,
    div: [1, 2],
    items: [{ motif: "f", at: [0.5, 0.5], size: 24 }],
  });
  const ys = matrices(renderTile(scales).svg).map((m) => apply(m, [5, 5])[1]);
  for (let i = 1; i < ys.length; i++)
    expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]);
  expect(ys).toEqual([-10, 0, 0, 10, 20, 20, 30, 40, 40, 50]);
});
it("按实际色值去重，区域输出只复用相交花回，筛层保留原叠放顺序", () => {
  const w = sample({
    type: "wallpaper",
    id: "a",
    group: "p2",
    items: [item, { ...item, fills: ["same"] }, { ...item, fills: ["red"] }],
  });
  w.palette.push({ id: "same", hex: "#000000" }, { id: "red", hex: "#FF0000" });
  w.layers.unshift({ id: "b", type: "fill", color: "red", opacity: 0.2 });
  const region = renderRegion(
    w,
    { originMm: [-10, 20], widthMm: 90, heightMm: 60 },
    { layers: ["a", "b"] },
  );
  expect(region.match(/<path /g)).toHaveLength(2);
  expect(region.match(/<g id="tile"/g)).toHaveLength(1);
  expect(region.match(/href="#tile"/g)).toHaveLength(6);
  expect(region.indexOf('opacity="0.2"')).toBeLessThan(
    region.indexOf('opacity="1"'),
  );
  expect(renderTile(w, { layers: ["a"] }).svg).not.toContain('opacity="0.2"');
});
it("位图仅定义一次，转义并还原 URL，跳过内部引用、注释和已有 data URI", async () => {
  const w = sample({
    type: "wallpaper",
    id: "a",
    group: "p2",
    items: [item, { ...item, fills: ["unused"] }],
  });
  w.motifs.f = { kind: "raster", href: "a.png", px: [16, 8] };
  const href = "a&b'<>.png";
  const { svg } = renderTile(w, { resolveHref: () => href });
  expect(svg.match(/<image /g)).toHaveLength(1);
  expect(svg).toContain("a&amp;b&apos;&lt;&gt;.png");
  const load = vi.fn(
    async () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" }),
  );
  const extra =
    '<image title=" href=\'ignore\'" href="a&AMP;b&APOS;&LT;&GT;.png"/><image href="data:abc"/><!-- <image href="skip"/> -->';
  const result = await inlineImages(svg + extra, load);
  expect(load).toHaveBeenCalledExactlyOnceWith(href);
  expect(result.match(/data:image\/png;base64,AQIDBA==/g)).toHaveLength(2);
  expect(result).toContain('href="#m0"');
  expect(result).toContain('href="data:abc"');
});
it("生成器夹紧计数，团花按层和花心循环套色，PNG 非空", async () => {
  const meander = generators.get("meander");
  expect(meander?.({ turns: 99 })).toEqual(meander?.({ turns: 6 }));
  expect(meander?.({})).toEqual(meander?.({ turns: 2 }));
  const w = sample();
  w.palette.push({ id: "red", hex: "#FF0000" });
  w.motifs.f = {
    kind: "gen",
    gen: "rosette",
    params: { n: 6, layers: 3 },
    fills: ["black", "red"],
  };
  const { svg } = renderTile(w);
  expect(svg.match(/fill="#FF0000"/g)).toHaveLength(2);
  expect(svg.match(/fill="#000000"/g)).toHaveLength(2);
  const { pixels, width, height } = await renderPixels(svg, 254);
  expect([width, height]).toEqual([400, 400]);
  expect(pixels.some((v) => v > 0)).toBe(true);
});
it("浏览器入口在 Node 明确提示运行环境", async () => {
  await expect(rasterize("<svg/>", 2)).rejects.toThrow(/浏览器/);
});
it("浏览器光栅化先内联图片，按 viewBox 设置画布并释放 URL", async () => {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: vi.fn() }),
  };
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const create = vi.spyOn(URL, "createObjectURL");
  vi.stubGlobal("document", { createElement: () => canvas });
  vi.stubGlobal(
    "Image",
    class {
      async decode() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    async () => new Response(new Blob(["x"], { type: "image/png" })),
  );
  vi.stubGlobal("createImageBitmap", async () => canvas);
  try {
    await rasterize(
      '<svg viewBox="0 0 12 8"><image href="img.png"/></svg>',
      2.5,
    );
    expect([canvas.width, canvas.height]).toEqual([30, 20]);
    expect(await (create.mock.calls[0][0] as Blob).text()).toContain(
      "data:image/png;base64,eA==",
    );
    expect(revoke).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
it("文本视图展示溯源，差异按编号匹配并保留增删和转义后的指针", () => {
  const w = sample();
  w.sources = [{ id: "s", title: "来源" }];
  const next = applyOps(
    w,
    [
      {
        op: "add_layer",
        index: 0,
        def: { id: "paper", type: "fill", color: "black" },
      },
      { op: "set_color", color: "black", hex: "#123456" },
      { op: "set_repeat", w: 60, h: 40 },
      { op: "replace_motif", motif: "~/", def: w.motifs.f },
      { op: "set_craft", craft: { dpi: 400 } },
    ],
    { actor: "ai", model: "test" },
  );
  next.sources = [];
  const changes = diff(w, next);
  expect(diff(w, structuredClone(w))).toEqual([]);
  expect(changes.map((c) => c.path)).toEqual(
    expect.arrayContaining([
      "/layers/0",
      "/palette/0/hex",
      "/repeat/w",
      "/motifs/~0~1",
      "/craft",
      "/sources/0",
      "/provenance/ops",
      "/provenance/ai",
    ]),
  );
  expect(changes.find((c) => c.kind === "remove")).not.toHaveProperty("after");
  expect(changes.find((c) => c.kind === "add")).not.toHaveProperty("before");
  expect(toText(next)).toContain("AI 生成（test）");
  expect(toText(next)).toContain("60 × 40 毫米");
});
it("错误路径优先选择匹配的母题分支", () => {
  const w = sample();
  expect(() =>
    parse({ ...w, motifs: { a: { kind: "gen", params: {}, fills: [] } } }),
  ).toThrow("/motifs/a/gen");
});
it("六方镜像按基坐标方向区分 p3m1 与 p31m，带饰按中线反射", () => {
  // (x,y)=(1/8,1/4) 对应 (u,v)=(3/8,1/2)。
  expect(apply(symmetry.groups.p3m1.ops[3], [0.125, 0.25])).toEqual([
    -0.3125, -0.1875,
  ]);
  expect(apply(symmetry.groups.p31m.ops[3], [0.125, 0.25])).toEqual([
    0.3125, 0.1875,
  ]);
  expect(apply(symmetry.friezeGroups.p11g[1], [0.125, 0.25])).toEqual([
    0.625, 0.75,
  ]);
});
