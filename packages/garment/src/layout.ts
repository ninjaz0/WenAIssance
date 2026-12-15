import { styles, type Style } from "./styles";
import { slots, type Slot } from "./derive";
import type { Colors } from "./derive";
import { dimensions, silk, strips, type Skirt } from "./pleat";

export type TileSet = Record<
  Slot,
  { svg: string; widthMm: number; heightMm: number }
>;
export type Mapping = Record<Slot, Slot>;
export const matching: Mapping = {
  main: "main",
  ground: "ground",
  border: "border",
  inner: "inner",
};

// 仅处理引擎生成并已内联的可信 SVG。不同花回会重复使用 frame、m0 等局部编号。
function symbol(slot: Slot, tile: TileSet[Slot]) {
  const body = tile.svg
    .slice(tile.svg.indexOf(">") + 1, tile.svg.lastIndexOf("</svg>"))
    .replace(/(id="|href="#|url\(#)([\w-]+)/g, `$1${slot}-$2`);
  return `<symbol id="${slot}" viewBox="0 0 ${tile.widthMm} ${tile.heightMm}">${body}</symbol>`;
}
function rect(x: number, y: number, w: number, h: number, fill: string) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
}
export const aligned = { x: 0, y: 0, rotate: 0 };
export type Band = {
  id: string;
  region: string;
  label: string;
  y: number;
  height: number;
  length: number;
  // 可调的带：对应的模板参数和不与下一条带或裙摆重叠的最大带高。
  param?: "kneeHeight" | "hemHeight";
  max?: number;
};
// 带高下限，建议带高和回读共用。
export const bandMin = 20;
// 带饰沿整条绑定边铺开，花回缩放到带高。排布、S005 和快照都按这里换算。
export function bands(params: Skirt, style: Style): Band[] {
  if (style === "pleated" || style === "shawl") {
    const { width, length, border } = styles[style].defaults;
    const skirt = style === "pleated";
    return [
      {
        id: skirt ? "hem-print" : "ends-print",
        region: skirt ? "hem" : "border",
        label: skirt ? "百褶裙下摆" : "披肩边饰",
        y: skirt ? length - border - 16 : 12,
        height: border,
        length: width,
      },
    ];
  }
  if (style === "scarf")
    return [
      {
        id: "border-print",
        region: "border",
        label: "方巾边饰",
        y: 0,
        height: silk.border,
        length: silk.side,
      },
    ];
  const length = params.door + params.count * params.p;
  return [
    {
      id: "knee",
      region: "knee_band",
      label: "膝襕",
      y: params.knee,
      height: params.kneeHeight,
      length,
      param: "kneeHeight",
      max: params.hem - params.knee,
    },
    {
      id: "hem",
      region: "hem_band",
      label: "底襕",
      y: params.hem,
      height: params.hemHeight,
      length,
      param: "hemHeight",
      max: params.length - params.hem,
    },
  ];
}
export type Placement = typeof aligned;
function pattern(
  name: string,
  slot: Slot,
  width: number,
  height: number,
  placement = aligned,
) {
  const { x, y, rotate } = placement;
  return `<pattern id="${name}" width="${width}" height="${height}" patternUnits="userSpaceOnUse" patternTransform="translate(${x} ${y}) rotate(${rotate})"><use href="#${slot}" width="${width}" height="${height}"/></pattern>`;
}
const waistHeight = { mamian: 45, pleated: 42 };
const endFlower = { size: 290, y: 260 };
const pleatedFlower = {
  size: 174,
  y: styles.pleated.defaults.length - 195,
  step: (6 * styles.pleated.defaults.width) / styles.pleated.defaults.folds,
};

// 与下方排布共用毫米坐标。返回要编辑的分区，分区当前采用的纹样另由 map 决定。
export function regionAt(
  params: Skirt,
  style: Style,
  x: number,
  y: number,
): Slot | undefined {
  if (style === "scarf") {
    const { side, border, center } = silk;
    const horizontal = Math.min(x, side - x) < border;
    const vertical = Math.min(y, side - y) < border;
    if (horizontal && vertical) return "main";
    if (horizontal || vertical) return "border";
    return Math.hypot(x - side / 2, y - side / 2) <= center / 2
      ? "main"
      : "ground";
  }
  const onBand = (v: number) =>
    bands(params, style).some((b) => v >= b.y && v < b.y + b.height);
  if (style === "shawl") {
    const { length, width } = styles.shawl.defaults;
    const v = Math.min(y, length - y);
    if (onBand(v)) return "border";
    return Math.max(Math.abs(x - width / 2), Math.abs(v - endFlower.y)) <=
      endFlower.size / 2
      ? "main"
      : "ground";
  }
  if (y < waistHeight[style]) return;
  if (style === "pleated") {
    const { step, size, y: center } = pleatedFlower;
    if (
      Math.max(Math.abs((x % step) - step / 2), Math.abs(y - center)) <=
      size / 2
    )
      return "main";
    return onBand(y) ? "border" : "ground";
  }
  const strip = strips(params).find((s) => x >= s.u && x < s.u + s.w);
  if (!strip) return;
  if (strip.region === "inner") return "inner";
  if (onBand(y)) return "border";
  return strip.region === "door" ? "main" : "ground";
}

export function layout(
  params: Skirt,
  style: Style,
  colors: Colors,
  repeat: number,
  tiles: TileSet,
  map: Mapping,
  placement = aligned,
) {
  const { w, h } =
    style === "mamian"
      ? { w: dimensions(params).used, h: params.length }
      : style === "scarf"
        ? { w: silk.side, h: silk.side }
        : { w: styles[style].defaults.width, h: styles[style].defaults.length };
  const { gold, base } = colors;
  // 只嵌入排布引用的花回，未引用的槽位不进导出文件。方巾没有褶里，不用里纹。
  const used = new Set([
    map.main,
    map.ground,
    map.border,
    ...(style === "mamian" ? [map.inner] : []),
  ]);
  const defs = slots.filter((k) => used.has(k)).map((k) => symbol(k, tiles[k]));
  const ratio = (k: Slot) => tiles[k].heightMm / tiles[k].widthMm;
  const repeatHeight = repeat * ratio(map.ground);
  defs.push(pattern("face-print", map.ground, repeat, repeatHeight, placement));
  if (style === "mamian")
    defs.push(
      pattern(
        "inner-print",
        map.inner,
        repeat,
        repeat * ratio(map.inner),
        placement,
      ),
    );
  function band({ id, y, height, length }: Band) {
    defs.push(pattern(id, map.border, height / ratio(map.border), height));
    return `<g transform="translate(0 ${y})">${rect(0, 0, length, height, `url(#${id})`)}${[1, 5, height - 7, height - 3].map((v) => rect(0, v, length, 1.5, gold)).join("")}</g>`;
  }
  const body = [rect(0, 0, w, h, base)];
  function main(size: number, x: number, y: number) {
    return `<use href="#${map.main}" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}"/>`;
  }
  if (style === "pleated") {
    const { step, size, y } = pleatedFlower;
    body.push(
      rect(0, 0, w, h, "url(#face-print)"),
      rect(0, 0, w, waistHeight.pleated, base),
      rect(0, 36, w, 2, gold),
      band(bands(params, style)[0]),
      rect(0, h - 7, w, 2, gold),
    );
    for (let x = step / 2; x < w; x += step) body.push(main(size, x, y));
  } else if (style === "shawl") {
    body.push(rect(0, 0, w, h, "url(#face-print)"));
    const end =
      band(bands(params, style)[0]) + main(endFlower.size, w / 2, endFlower.y);
    body.push(end, `<g transform="rotate(180 ${w / 2} ${h / 2})">${end}</g>`);
    for (const x of [6, 12, w - 14, w - 8]) body.push(rect(x, 0, 2, h, gold));
  } else if (style === "scarf") {
    const { border, center } = silk;
    const [edgeBand] = bands(params, style);
    body.push(rect(0, 0, w, h, "url(#face-print)"));
    const edge = band(edgeBand);
    for (let i = 0; i < 4; i++)
      body.push(
        `<g transform="rotate(${i * 90} ${w / 2} ${h / 2})">${edge}</g>`,
      );
    for (const x of [border / 2, w - border / 2])
      for (const y of [border / 2, h - border / 2])
        body.push(main(border, x, y));
    defs.push(
      `<clipPath id="medallion"><circle cx="${w / 2}" cy="${h / 2}" r="${center / 2}"/></clipPath>`,
    );
    body.push(
      `<g clip-path="url(#medallion)">${main(center, w / 2, h / 2)}</g><circle cx="${w / 2}" cy="${h / 2}" r="${center / 2}" fill="none" stroke="${gold}" stroke-width="4"/>`,
    );
  } else {
    const { door, count, p } = params;
    const strip = bands(params, style).map(band).join("");
    const doorPrint = [150, 357, 528, 724]
      .map((y) => main(door * (y === 357 ? 0.96 : 0.65), door / 2, y))
      .join("");
    defs.push(`<g id="outer">${rect(0, 0, door, h, base)}${doorPrint}
 <rect x="5" y="0" width="${door - 10}" height="${h}" stroke="${gold}" stroke-width="2" fill="none"/>
 <g transform="translate(${door} 0)">${rect(0, 0, count * p, h, "url(#face-print)")}</g>${strip}</g>`);
    defs.push(
      `<g id="lining">${rect(0, 0, count * params.d * 2, h, "url(#inner-print)")}</g>`,
    );
    for (const { region, x, u, w: width } of strips(params)) {
      const offset = region === "face" ? door + x : x;
      body.push(
        `<svg x="${u}" width="${width}" height="${h}" viewBox="${offset} 0 ${width} ${h}" overflow="hidden"><use href="#${region === "inner" ? "lining" : "outer"}"/></svg>`,
      );
    }
    body.push(
      rect(0, 0, w, waistHeight.mamian, base),
      ...[4, 35, 40, h - 6].map((y) => rect(0, y, w, 2, gold)),
    );
  }
  const content = `<defs>${defs.join("")}</defs>${body.join("")}`;
  return {
    w,
    h,
    content,
    repeatHeight,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="0 0 ${w} ${h}">${content}</svg>`,
  };
}
