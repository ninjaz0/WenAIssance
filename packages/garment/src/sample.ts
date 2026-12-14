import mamian from "../../../data/garments/mamian.json";
import scarfTemplate from "../../../data/garments/scarf.json";
import tiles from "../../../data/garments/tiles.json";
import { slots, type Slot } from "./derive";
import { matching, type Mapping, type Placement } from "./layout";
import { palettes } from "./palettes";
import { checkSkirt, skirt, type Skirt } from "./pleat";

import type { Collection } from "./collection";
export interface Sample {
  collection?: Collection;
  params: Skirt;
  scarf: boolean;
  color: number;
  repeat: number;
  open: number;
  mapping?: Mapping;
  placement?: Placement;
}

export function snapshot(
  {
    params,
    scarf,
    color,
    repeat,
    open,
    placement,
    collection,
    mapping = matching,
  }: Sample,
  at: string,
  id: string,
) {
  const template = scarf ? scarfTemplate : mamian;
  const assign = Object.fromEntries(
    Object.entries(template.slots).map(([region, slot]) => [
      region,
      slot === "inner" || slot === "ground"
        ? {
            slot,
            scale: repeat / (collection?.tiles[mapping[slot]].widthMm ?? 80),
            ...(placement
              ? { rotate: placement.rotate, offset: [placement.x, placement.y] }
              : {}),
          }
        : { slot, scale: 1 },
    ]),
  );
  return {
    version: "0.1",
    id,
    name: `${palettes[color].name} · ${scarf ? "方巾" : "马面裙"}`,
    created: at,
    updated: at,
    source: {
      image: null,
      analysis: null,
      refs: collection?.origin.sources ?? [],
    },
    recognition: null,
    wenpus: collection
      ? { ...collection.records, original: collection.origin }
      : Object.fromEntries(slots.map((k) => [k, tiles[color][k].record])),
    outfit: {
      version: "0.1",
      id: `of_${template.id}`,
      template: template.id,
      params: scarf ? scarfTemplate.defaults : params,
      patterns: mapping,
      assign,
      placement: null,
      diagnostics: [],
    },
    steps: [
      {
        at,
        actor: "human",
        action: "保存试样",
        model: null,
        note: collection
          ? "保留原谱，选择配色与分区参数"
          : "选用示例配套与分区参数",
      },
    ],
    preview: {
      ...(collection?.raster ? { attachments: collection.attachments } : {}),
      kind: collection ? "garment-palette-v1" : "garment-demo-v1",
      color,
      repeat,
      open,
    },
  };
}

function numberIn(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

// 此处只接受该版本的示例。实际工作台记录需要由设计存储和纹谱引擎读取。
export function restore(
  input: unknown,
  collection?: Collection,
): Sample | undefined {
  if (!input || typeof input !== "object") return;
  const { preview, outfit, wenpus } = input as ReturnType<typeof snapshot>;
  if (
    preview?.kind !== (collection ? "garment-palette-v1" : "garment-demo-v1") ||
    !outfit ||
    !wenpus
  )
    return;
  const { color, repeat, open } = preview;
  if (
    !numberIn(color, 0, tiles.length - 1) ||
    !numberIn(repeat, 40, 120) ||
    !numberIn(open, 0, 100)
  )
    return;
  const { template, patterns, params } = outfit;
  if (
    !params ||
    !patterns ||
    !slots.every((k) => slots.includes(patterns[k]) && Object.hasOwn(wenpus, k))
  )
    return;
  const mapping = Object.fromEntries(
    slots.map((k) => [k, patterns[k]]),
  ) as Record<Slot, Slot>;
  const face = outfit.assign?.[template === "scarf" ? "ground" : "pleat_face"];
  if (!face) return;
  const { offset, rotate } = face;
  const placement =
    offset !== undefined || rotate !== undefined
      ? { x: offset?.[0] ?? 0, y: offset?.[1] ?? 0, rotate: rotate ?? 0 }
      : undefined;
  if (
    placement &&
    (!numberIn(placement.x, -80, 80) ||
      !numberIn(placement.y, -80, 80) ||
      !numberIn(placement.rotate, -180, 180))
  )
    return;
  if (template === "scarf")
    return {
      scarf: true,
      collection,
      params: skirt,
      color,
      repeat,
      open,
      mapping,
      placement,
    };
  if (template !== "mamian" || !("count" in params)) return;
  if (
    !numberIn(params.count, 5, 9) ||
    !numberIn(params.p, 24, 40) ||
    !numberIn(params.d, 12, 36) ||
    !numberIn(params.width, 1200, 2400) ||
    !numberIn(params.waist, 1, 2400)
  )
    return;
  const safe = {
    ...skirt,
    count: params.count,
    p: params.p,
    d: params.d,
    width: params.width,
    waist: params.waist,
  };
  if (
    checkSkirt(safe).length ||
    Object.entries(safe).some(([k, v]) => v !== params[k as keyof Skirt])
  )
    return;
  return {
    scarf: false,
    collection,
    params: safe,
    color,
    repeat,
    open,
    mapping,
    placement,
  };
}
