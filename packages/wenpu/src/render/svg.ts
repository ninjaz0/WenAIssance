import type { Wenpu, RenderOptions, Point } from "../types.ts";
import { layout, placement, copies, shapeResolver } from "./expand.ts";
import type { Shape } from "./expand.ts";

function xmlAttribute(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&apos;");
}

function define(shape: Shape, opts: RenderOptions) {
  if (shape.href !== undefined) {
    const href = opts.resolveHref?.(shape.href) ?? shape.href;
    return `<image width="${shape.viewBox[2]}" height="${shape.viewBox[3]}" href="${xmlAttribute(href)}"/>`;
  }
  return shape.paths
    .map(
      ({ d }, i) => `<path d="${xmlAttribute(d)}" fill="${shape.colors[i]}"/>`,
    )
    .join("");
}
function tile(w: Wenpu, opts: RenderOptions) {
  const { w: width, h: height } = w.repeat;
  const rect = `<rect width="${width}" height="${height}"`;
  const defs = [`<clipPath id="frame">${rect}/></clipPath>`];
  const ids = new Map<string, string>();
  const palette = new Map(w.palette.map((c) => [c.id, c.hex]));
  const resolve = shapeResolver(w, palette);
  const body = ['<g clip-path="url(#frame)">'];
  for (const layer of w.layers) {
    if (opts.layers && !opts.layers.includes(layer.id)) continue;
    body.push(`<g opacity="${layer.opacity ?? 1}">`);
    if (layer.type === "fill")
      body.push(`${rect} fill="${palette.get(layer.color) ?? "none"}"/>`);
    else {
      const cell = layout(layer, w.repeat);
      for (const item of layer.items) {
        const shape = resolve(item);
        if (!shape) continue;
        const key = JSON.stringify([item.motif, shape.colors]);
        let id = ids.get(key);
        if (!id) {
          id = `m${ids.size}`;
          ids.set(key, id);
          defs.push(`<g id="${id}">${define(shape, opts)}</g>`);
        }
        const base = placement(item, shape, cell);
        for (const m of copies(cell, base, shape, {
          left: 0,
          top: 0,
          right: width,
          bottom: height,
        })) {
          body.push(`<use href="#${id}" transform="matrix(${m.join(" ")})"/>`);
        }
      }
    }
    body.push("</g>");
  }
  return { defs: defs.join(""), body: `${body.join("")}</g>` };
}
function svg(width: number, height: number, defs: string, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}mm" height="${height}mm"><defs>${defs}</defs>${body}</svg>`;
}
export function renderTile(w: Wenpu, opts: RenderOptions = {}) {
  const { w: widthMm, h: heightMm } = w.repeat;
  const { defs, body } = tile(w, opts);
  return { svg: svg(widthMm, heightMm, defs, body), widthMm, heightMm };
}
export function renderRegion(
  w: Wenpu,
  region: { widthMm: number; heightMm: number; originMm?: Point },
  opts: RenderOptions = {},
): string {
  const { widthMm, heightMm, originMm: [x, y] = [0, 0] } = region;
  if (
    ![x, y, widthMm, heightMm].every(Number.isFinite) ||
    widthMm <= 0 ||
    heightMm <= 0
  )
    throw new Error("区域坐标应为有限值，宽高应为正数");
  const { w: width, h: height } = w.repeat;
  const { defs, body } = tile(w, opts);
  const uses = [];
  for (
    let j = Math.floor(y / height);
    j < Math.ceil((y + heightMm) / height);
    j++
  )
    for (
      let i = Math.floor(x / width);
      i < Math.ceil((x + widthMm) / width);
      i++
    )
      uses.push(
        `<use href="#tile" x="${i * width - x}" y="${j * height - y}"/>`,
      );
  return svg(
    widthMm,
    heightMm,
    `${defs}<g id="tile">${body}</g>`,
    uses.join(""),
  );
}
