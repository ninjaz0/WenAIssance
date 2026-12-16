import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyOps,
  check,
  newWanParams,
  parse,
  renderRegion,
  renderTile,
  symmetry,
} from "../index.ts";
import { renderPixels } from "../node-raster.ts";
import type { Matrix } from "../symmetry/matrix.ts";
import { apply, identity, multiply, translate } from "../symmetry/matrix.ts";
import type {
  FriezeGroup,
  PatternLayer,
  Point,
  WallpaperGroup,
  Wenpu,
} from "../types.ts";
import { sample } from "./sample.ts";
import wanP4 from "./fixtures/wan-p4.json" with { type: "json" };

type Picture = Awaited<ReturnType<typeof renderPixels>>;
function alpha(image: Picture, x: number, y: number) {
  const { width: w, height: h, pixels } = image;
  const i = ((x % w) + w) % w,
    j = ((y % h) + h) % h;
  return pixels[4 * (j * w + i) + 3] / 255;
}
// 归一化坐标以像素中心为采样点，周期边界也做双线性插值。
function sampleAlpha(image: Picture, u: number, v: number) {
  const x = u * image.width - 0.5,
    y = v * image.height - 0.5;
  const i = Math.floor(x),
    j = Math.floor(y);
  const a = x - i,
    b = y - j;
  return (
    (1 - b) * ((1 - a) * alpha(image, i, j) + a * alpha(image, i + 1, j)) +
    b * ((1 - a) * alpha(image, i, j + 1) + a * alpha(image, i + 1, j + 1))
  );
}
function error(
  a: Picture,
  b: Picture,
  map: (x: number, y: number) => Point,
  isolated = false,
) {
  let difference = 0,
    ink = 0;
  for (let j = 0; j < a.height; j += 2)
    for (let i = 0; i < a.width; i += 2) {
      const v = alpha(a, i, j);
      const [x, y] = map((i + 0.5) / a.width, (j + 0.5) / a.height);
      // 团花只在本单元内绕中心旋转，矩形平移晶格没有六重旋转对称性。
      const outside = isolated && (x < 0 || y < 0 || x >= 1 || y >= 1);
      difference += Math.abs(v - (outside ? 0 : sampleAlpha(b, x, y)));
      ink += v;
    }
  expect(ink).toBeGreaterThan(100);
  return difference / ink;
}
async function expectSeams(
  doc: Wenpu,
  dpi: number,
  axes: ("x" | "y")[] = ["x", "y"],
) {
  const { w, h } = doc.repeat;
  const layer = doc.layers[0] as PatternLayer;
  const image = await renderPixels(renderTile(doc).svg, dpi);
  const large = await renderPixels(
    renderTile({
      ...doc,
      repeat: { w: 2 * w, h: 2 * h },
      layers: [{ ...layer, div: [2, 2] }],
    }).svg,
    dpi,
  );
  for (const axis of axes) {
    const vertical = axis === "x";
    let delta = 0,
      ink = 0;
    for (let i = -4; i < 4; i++)
      for (let j = 0; j < 400; j++) {
        const t = (j + 0.5) / 400;
        const x = vertical ? (i + 0.5) / image.width : t,
          y = vertical ? t : (i + 0.5) / image.height;
        const a = sampleAlpha(image, x, y);
        const b = sampleAlpha(
          large,
          (x + Number(vertical)) / 2,
          (y + Number(!vertical)) / 2,
        );
        ink += a;
        delta += Math.abs(a - b);
      }
    expect(ink).toBeGreaterThan(20);
    expect(delta / ink).toBeLessThan(0.16);
  }
  return { image, large };
}

// 外边界按周期接回。笔画用四连通，留白用互补的八连通，避免把斜向尖角误判为孔洞。
function regions({ width, height, pixels }: Picture, foreground = true) {
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++)
    ink[i] = Number(pixels[4 * i + 3] >= 128 === foreground);
  const queue: number[] = [];
  function visit(i: number) {
    if (!ink[i]) return;
    ink[i] = 0;
    queue.push(i);
  }
  let count = 0;
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start]) continue;
    count++;
    queue.length = 0;
    visit(start);
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k],
        x = i % width,
        left = x === 0 ? i + width - 1 : i - 1,
        right = x === width - 1 ? i - width + 1 : i + 1;
      visit(left);
      visit(right);
      visit((i - width + ink.length) % ink.length);
      visit((i + width) % ink.length);
      if (!foreground) {
        visit((left - width + ink.length) % ink.length);
        visit((left + width) % ink.length);
        visit((right - width + ink.length) % ink.length);
        visit((right + width) % ink.length);
      }
    }
  }
  return count;
}

const wallpaper: Record<WallpaperGroup, number> = {
  p1: 1,
  p2: 2,
  pm: 2,
  pg: 2,
  cm: 2,
  pmm: 4,
  pmg: 4,
  pgg: 4,
  cmm: 4,
  p4: 4,
  p4m: 8,
  p4g: 8,
  p3: 3,
  p3m1: 6,
  p31m: 6,
  p6: 6,
  p6m: 12,
};
const frieze: Record<FriezeGroup, number> = {
  p1: 1,
  p11g: 2,
  p1m1: 2,
  p11m: 2,
  p2: 2,
  p2mg: 4,
  p2mm: 4,
};
const cases: {
  layer: PatternLayer;
  order: number;
  ops: Matrix[];
  centered?: boolean;
  ratio?: number;
}[] = [];
for (const group of Object.keys(wallpaper) as WallpaperGroup[]) {
  const spec = symmetry.groups[group];
  cases.push({
    layer: { type: "wallpaper", id: "a", group, items: [] },
    ops: spec.ops,
    order: wallpaper[group],
    centered: ["cm", "cmm", "p3", "p3m1", "p31m", "p6", "p6m"].includes(group),
    ratio: spec.ratio,
  });
}
for (const group of Object.keys(frieze) as FriezeGroup[]) {
  cases.push({
    layer: { type: "frieze", id: "a", group, items: [] },
    ops: symmetry.friezeGroups[group],
    order: frieze[group],
  });
}
for (const [group, order] of Object.entries({ C3: 3, C6: 6, D4: 8, D6: 12 })) {
  cases.push({
    layer: { type: "rosette", id: "a", group, items: [] },
    ops: symmetry.rosetteOps(group),
    order,
    ratio: 1.2,
  });
}
for (const { layer, order, ops, centered, ratio = 1 } of cases) {
  describe(`${layer.type} / ${layer.group}`, () => {
    const near = (x: number) => Math.abs(x) < 1e-8;
    function equivalent(a: Matrix, b: Matrix) {
      if (!a.slice(0, 4).every((v, i) => near(v - b[i]))) return false;
      const x = a[4] - b[4],
        y = a[5] - b[5];
      if (layer.type === "rosette") return near(x) && near(y);
      const integer = (v: number) => near(v - Math.round(v));
      if (layer.type === "frieze") return integer(x) && near(y);
      return (
        (integer(x) && integer(y)) ||
        (!!centered && integer(x - 0.5) && integer(y - 0.5))
      );
    }
    it("对真平移晶格取模后阶数正确，有单位元、逆元且封闭", () => {
      expect(ops).toHaveLength(order);
      expect(ops.some((op) => equivalent(op, identity))).toBe(true);
      for (const a of ops) {
        expect(ops.filter((b) => equivalent(a, b))).toHaveLength(1);
        expect(ops.some((b) => equivalent(multiply(a, b), identity))).toBe(
          true,
        );
        // 即使操作本身没有平移分量，也要验证它保持整条平移晶格。
        const translations =
          layer.type === "rosette"
            ? []
            : layer.type === "frieze"
              ? [translate(1, 0)]
              : [translate(1, 0), translate(0, 1)];
        if (centered) translations.push(translate(0.5, 0.5));
        for (const vector of translations)
          expect(equivalent(a, multiply(a, vector))).toBe(true);
        for (const b of ops)
          expect(ops.some((c) => equivalent(multiply(a, b), c))).toBe(true);
      }
    });
    const w = 40,
      h = w * ratio;
    function pattern(at: Point, size: number) {
      const doc = sample({
        ...layer,
        items: [{ motif: "f", at, size, rotate: 13 }],
      });
      doc.repeat = { w, h };
      return doc;
    }
    const dpi = 254;
    it("非特殊位置的手性图形在每个操作下不变，任意平移不通过", async () => {
      const doc = pattern(
        layer.type === "rosette" ? [0.28, 0.36] : [0.17, 0.29],
        6,
      );
      const image = await renderPixels(renderTile(doc).svg, dpi);
      for (const op of ops) {
        const map = (x: number, y: number): Point => {
          if (layer.type !== "rosette") return apply(op, [x, y]);
          const [u, v] = apply(op, [(x - 0.5) * w, (y - 0.5) * h]);
          return [u / w + 0.5, v / h + 0.5];
        };
        expect(error(image, image, map, layer.type === "rosette")).toBeLessThan(
          0.12,
        );
      }
      if (centered)
        expect(error(image, image, (x, y) => [x + 0.5, y + 0.5])).toBeLessThan(
          0.12,
        );
      expect(
        error(image, image, (x, y) => [x + 0.137, y + 0.183]),
      ).toBeGreaterThan(0.4);
    });
    it("跨界像素带与双倍花回内部接缝一致，区域原点可分数平移", async () => {
      const doc = pattern([0.018, 0.021], 11);
      const { image } = await expectSeams(doc, dpi);
      const shifted = await renderPixels(
        renderRegion(doc, {
          widthMm: w,
          heightMm: h,
          originMm: [0.37 * w, 0.41 * h],
        }),
        dpi,
      );
      expect(
        error(shifted, image, (x, y) => [x + 0.37, y + 0.41]),
      ).toBeLessThan(0.11);
    });
  });
}

// 从文档取完整配方，先按实际用色检查，再去底色检验笔画，避免整张不透明导致误判。
function ruyiRecipe(id: string, source = "../../README.md") {
  const text = readFileSync(new URL(source, import.meta.url), "utf8");
  for (const block of text.split("```json").slice(1)) {
    const [json] = block.split("```", 1);
    if (!json.includes(`"wp_ruyi_${id}"`)) continue;
    const doc = parse(JSON.parse(json));
    expect(check(doc).filter((d) => d.level === "error")).toEqual([]);
    return doc;
  }
  throw new Error(`缺少如意云头配方 ${id}`);
}

function withoutGround(doc: Wenpu) {
  return applyOps(doc, [{ op: "remove_layer", layer: "ground" }]);
}

it("三瓣双卷按 p1 带心铺排，跨边无缝，两朵错行且卷心向外敞开", async () => {
  const { image } = await expectSeams(withoutGround(ruyiRecipe("head")), 254);
  expect(regions(image)).toBe(2);
  expect(regions(image, false)).toBe(1);
  expect(error(image, image, (x, y) => [x + 0.5, y + 0.5])).toBeLessThan(0.01);
  expect(error(image, image, (x, y) => [1 - x, y])).toBeLessThan(0.01);
});

it("四合如意配方用四朵单云组成，在 D4 的八个操作下不变", async () => {
  const doc = ruyiRecipe("four");
  expect(ruyiRecipe("four", "../../../../docs/wenpu-spec.md")).toEqual(doc);
  expect(doc.layers[1]).toMatchObject({
    type: "rosette",
    group: "C4",
    items: [{ at: [0.25, 0.25], size: (17 * doc.repeat.w) / 40, rotate: -45 }],
  });
  const image = await renderPixels(renderTile(withoutGround(doc)).svg, 254);
  expect(regions(image)).toBe(4);
  expect(regions(image, false)).toBe(1);
  const ops = symmetry.rosetteOps("D4");
  expect(ops).toHaveLength(8);
  // 正方形的 D4 操作把像素中心映射到像素中心，直接比对 RGBA，连内嵌色带一起检查。
  const { width, height, pixels } = image;
  expect(width).toBe(height);
  const center = (width - 1) / 2;
  for (const op of ops) {
    let delta = 0,
      ink = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [u, v] = apply(op, [x - center, y - center]);
        const i = 4 * (y * width + x);
        const j = 4 * (Math.round(v + center) * width + Math.round(u + center));
        for (let c = 0; c < 4; c++)
          delta += Math.abs(pixels[i + c] - pixels[j + c]);
        ink += pixels[i + 3];
      }
    expect(delta / (4 * ink)).toBeLessThan(0.01);
  }
});

it.each([254, 300])(
  "四合如意在 %i dpi 下遍历中瓣高度和肩部笔宽，四朵云头互不粘连",
  async (dpi) => {
    const recipe = ruyiRecipe("four");
    for (let peak = 16; peak <= 28; peak++) {
      for (let stroke = 6; stroke <= 10; stroke++) {
        const doc = applyOps(recipe, [
          { op: "set_gen_param", motif: "cloud", params: { peak, stroke } },
        ]);
        const image = await renderPixels(
          renderTile(doc, { layers: ["main"] }).svg,
          dpi,
        );
        expect(regions(image), `peak=${peak}, stroke=${stroke}`).toBe(4);
      }
    }
  },
);

it("垂云横襕按带饰 p1 水平平移，上沿和接弧各自跨过左右边界", async () => {
  const { image, large } = await expectSeams(
    withoutGround(ruyiRecipe("band")),
    254,
    ["x"],
  );
  expect(error(image, large, (x, y) => [(x + 1) / 2, y / 2])).toBeLessThan(
    0.01,
  );
  expect(error(image, image, (x, y) => [1 - x, y])).toBeLessThan(0.01);
  expect(regions(image)).toBe(2);
  expect(regions(image, false)).toBe(2);
  // 两条带之间的留白也要跨界，避免仅凭相同的周期误判为接续。
  for (let i = -4; i < 4; i++) {
    const x = (i + 0.5) / image.width;
    expect(sampleAlpha(image, x, 0.1)).toBe(1);
    expect(sampleAlpha(image, x, 0.125)).toBe(0);
    expect(sampleAlpha(image, x, 0.175)).toBe(1);
  }
});

async function continuous({
  group,
  centered = false,
  gen,
  params = {},
  positions,
  size,
  crossings,
}: {
  group: WallpaperGroup;
  centered?: boolean;
  gen: "wan" | "tortoise";
  params?: Record<string, unknown>;
  positions: Point[];
  size: number;
  crossings: number[];
}) {
  const doc = sample({
    type: "wallpaper",
    id: "a",
    group,
    centered,
    items: positions.map((at) => ({ motif: "f", at, size })),
  });
  doc.motifs.f = { kind: "gen", gen, params, fills: ["black"] };
  if (gen === "tortoise") doc.repeat.h = doc.repeat.w * Math.sqrt(3);
  expect(check(parse(doc)).filter((d) => d.level === "error")).toEqual([]);
  const { image, large } = await expectSeams(doc, 254);
  if (gen === "wan") expect(regions(large)).toBe(1);
  const { ops } = symmetry.groups[group];
  for (const op of ops)
    expect(error(image, image, (x, y) => apply(op, [x, y]))).toBeLessThan(0.12);
  if (centered || symmetry.groups[group].centered === "implicit")
    expect(error(image, image, (x, y) => [x + 0.5, y + 0.5])).toBeLessThan(
      0.12,
    );
  // 周期相同仍可能是断纹。在每个预定接头上，沿笔画跨过边界逐像素检查。
  for (const t of crossings)
    for (let i = -3; i < 3; i++) {
      expect(sampleAlpha(image, (i + 0.5) / image.width, t)).toBeGreaterThan(
        0.95,
      );
      expect(sampleAlpha(image, t, (i + 0.5) / image.height)).toBeGreaterThan(
        0.95,
      );
    }
  return image;
}

it("无形制的旧 p4 卍字在 200 dpi 下逐像素回放，四边仍接成一张网", async () => {
  // 样例与主纹层 RGBA 基准均取自 338432a 的 README 和渲染器。
  const doc = parse(wanP4);
  expect(doc.motifs.m.params).not.toHaveProperty("style");
  const image = await renderPixels(
    renderTile(doc, { layers: ["main"] }).svg,
    200,
  );
  expect(createHash("sha256").update(image.pixels).digest("hex")).toBe(
    "100dca8d653d4cd3288f29cdefe20a29cdf9ff316e08f3daecbc4fac2cec4ad0",
  );
  expect(regions(image)).toBe(1);
  for (let i = 0; i < 6; i++) {
    const middle = (i + 0.5) / 6;
    expect(sampleAlpha(image, middle, 0)).toBe(1);
    expect(sampleAlpha(image, 0, middle)).toBe(1);
  }
});

it("新建错行直连卍字保存后重开，形制、尺寸和跨花回接笔不变", async () => {
  const base = sample({
    type: "wallpaper",
    id: "a",
    group: "p1",
    centered: true,
    items: [{ motif: "f", at: [0.25, 0.25], size: 40 }],
  });
  const created = applyOps(
    base,
    [
      {
        op: "replace_motif",
        motif: "f",
        def: {
          kind: "gen",
          gen: "wan",
          params: newWanParams,
          fills: ["black"],
        },
      },
    ],
    { actor: "human" },
  );
  const reopened = parse(JSON.parse(JSON.stringify(created)));
  expect(reopened.motifs.f.params).toEqual({
    style: "linked",
    arm: 25,
    stroke: 8,
  });
  expect(renderTile(reopened)).toEqual(renderTile(created));
  const { large } = await expectSeams(reopened, 254);
  expect(regions(large)).toBe(1);
});

it.each(["left", "right"])(
  "linked %s 错行直连和细接笔都跨花回连通",
  async (direction) => {
    for (const arm of [undefined, 14]) {
      const image = await continuous({
        group: "p1",
        centered: true,
        gen: "wan",
        params: { style: "linked", direction, arm },
        positions: [[0.25, 0.25]],
        size: 40,
        crossings: [0, 0.5],
      });
      // 左上字的上臂在上边界转弯，细接笔只占主笔中间的一半。
      const left = direction === "left";
      expect(sampleAlpha(image, 0.125, 0)).toBe(left ? 1 : 0);
      expect(sampleAlpha(image, 0.375, 0)).toBe(left ? 0 : 1);
      expect(sampleAlpha(image, left ? 0.53 : 0.03, 0)).toBe(
        arm === undefined ? 1 : 0,
      );
    }
  },
);

it.each(["left", "right"])(
  "framed %s 四臂接框，框内透底，相邻方框连通",
  async (direction) => {
    const image = await continuous({
      group: "p1",
      gen: "wan",
      params: { style: "framed", direction },
      positions: [[0.5, 0.5]],
      size: 40,
      crossings: [0.5],
    });
    expect(sampleAlpha(image, 0.1, 0.3)).toBe(1);
    expect(sampleAlpha(image, 0.15, 0.15)).toBe(0);
    expect(sampleAlpha(image, 0.375, 0.25)).toBe(direction === "left" ? 1 : 0);
    expect(sampleAlpha(image, 0.625, 0.25)).toBe(direction === "left" ? 0 : 1);
  },
);

it.each([
  { direction: "left", arm: 20 },
  { direction: "right", arm: 14 },
])(
  "legacy p4 卍字按臂长 $arm 向 $direction 折，四臂接续",
  async ({ direction, arm }) => {
    const image = await continuous({
      group: "p4",
      gen: "wan",
      params: { style: "legacy", direction, arm },
      positions: [[0.25, 0.25]],
      size: 20,
      crossings: [0.25, 0.75],
    });
    // 从左上字心向上走，第一折只应出现在所选一侧。
    const length = arm / 200;
    const dx = direction === "left" ? -length / 2 : length / 2;
    const y = 0.25 - length;
    expect(sampleAlpha(image, 0.25 + dx, y)).toBe(1);
    expect(sampleAlpha(image, 0.25 - dx, y)).toBe(0);
  },
);

it("p4 每格一字时长臂细笔也跨过四边中点", async () => {
  await continuous({
    group: "p4",
    gen: "wan",
    params: { style: "legacy", arm: 26, stroke: 3 },
    positions: [[0.5, 0.5]],
    size: 40,
    crossings: [0.5],
  });
});

it("p4m 镜像卍字与方格相间，各接头连续", async () => {
  const image = await continuous({
    group: "p4m",
    gen: "wan",
    params: { style: "legacy" },
    positions: [
      [0.125, 0.125],
      [0.375, 0.375],
      [0.125, 0.375],
    ],
    size: 10,
    crossings: [0.125, 0.375, 0.625, 0.875],
  });
  // 对角镜轴上的字同时向两侧折，镜轴外只有一侧有墨。
  expect(sampleAlpha(image, 0.1, 0.075)).toBe(1);
  expect(sampleAlpha(image, 0.15, 0.075)).toBe(1);
  expect(sampleAlpha(image, 0.1, 0.325)).toBe(1);
  expect(sampleAlpha(image, 0.15, 0.325)).toBe(0);
});

it.each(["p6m", "cmm"] as const)(
  "%s 龟背错行共边，六条边都接续且格内透底",
  async (group) => {
    const decorated = group === "p6m";
    const params = decorated ? { double: true, ornament: "dot" } : {};
    const image = await continuous({
      group,
      gen: "tortoise",
      params,
      positions: [[0.5, 0.5]],
      size: 40,
      crossings: [0.5],
    });
    for (let k = 0; k < 6; k++) {
      const angle = (k * Math.PI) / 3;
      const ink = (distance: number) =>
        sampleAlpha(
          image,
          0.5 + distance * Math.cos(angle),
          0.5 + (distance * Math.sin(angle)) / Math.sqrt(3),
        );
      expect(ink(0.5)).toBeGreaterThan(0.95);
      expect(ink(0.46)).toBe(0);
      expect(ink(0.43)).toBe(decorated ? 1 : 0);
      expect(ink(0.2)).toBe(0);
      // 三格相交的顶点也不应露底。
      const corner = angle + Math.PI / 6;
      expect(
        sampleAlpha(
          image,
          0.5 + Math.cos(corner) / Math.sqrt(3),
          0.5 + Math.sin(corner) / 3,
        ),
      ).toBeGreaterThan(0.95);
    }
    expect(sampleAlpha(image, 0.5, 0.5)).toBe(decorated ? 1 : 0);
  },
);
