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
  const defs = slots.map((k) => symbol(k, tiles[k]));
  const ratio = (k: Slot) => tiles[k].heightMm / tiles[k].widthMm;
  const repeatHeight = repeat * ratio(map.ground);
  defs.push(
    pattern("face-print", map.ground, repeat, repeatHeight, placement),
    pattern(
      "inner-print",
      map.inner,
      repeat,
      repeat * ratio(map.inner),
      placement,
    ),
  );
  function band(id: string, y: number, height: number, width: number) {
    defs.push(pattern(id, map.border, height / ratio(map.border), height));
    return `<g transform="translate(0 ${y})">${rect(0, 0, width, height, `url(#${id})`)}${[1, 5, height - 7, height - 3].map((v) => rect(0, v, width, 1.5, gold)).join("")}</g>`;
  }
  const body = [rect(0, 0, w, h, base)];
  function main(size: number, x: number, y: number) {
    return `<use href="#${map.main}" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}"/>`;
  }
  if (style === "pleated") {
    const { border, folds } = styles.pleated.defaults;
    body.push(
      rect(0, 0, w, h, "url(#face-print)"),
      rect(0, 0, w, 42, base),
      rect(0, 36, w, 2, gold),
      band("hem", h - border - 16, border, w),
      rect(0, h - 7, w, 2, gold),
    );
    const step = (6 * w) / folds;
    for (let x = step / 2; x < w; x += step) body.push(main(174, x, h - 195));
  } else if (style === "shawl") {
    const { border } = styles.shawl.defaults;
    body.push(rect(0, 0, w, h, "url(#face-print)"));
    const end = band("ends", 12, border, w) + main(290, w / 2, 260);
    body.push(end, `<g transform="rotate(180 ${w / 2} ${h / 2})">${end}</g>`);
    for (const x of [6, 12, w - 14, w - 8]) body.push(rect(x, 0, 2, h, gold));
  } else if (style === "scarf") {
    const { side, border, center } = silk;
    body.push(rect(0, 0, w, h, "url(#face-print)"));
    const edge = band("border-print", 0, border, side);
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
    const { door, knee, kneeHeight, hem, hemHeight, count, p } = params;
    const closed = door + count * p;
    const bands =
      band("knee", knee, kneeHeight, closed) +
      band("hem", hem, hemHeight, closed);
    const doorPrint = [150, 357, 528, 724]
      .map((y) => main(door * (y === 357 ? 0.96 : 0.65), door / 2, y))
      .join("");
    defs.push(`<g id="outer">${rect(0, 0, door, h, base)}${doorPrint}
 <rect x="5" y="0" width="${door - 10}" height="${h}" stroke="${gold}" stroke-width="2" fill="none"/>
 <g transform="translate(${door} 0)">${rect(0, 0, count * p, h, "url(#face-print)")}</g>${bands}</g>`);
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
      rect(0, 0, w, 45, base),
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
