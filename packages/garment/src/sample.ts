import mamian from "../../../data/garments/mamian.json";
import scarfTemplate from "../../../data/garments/scarf.json";
import tiles from "../../../data/garments/tiles.json";
import type { Source, Wenpu } from "../../../contracts/index.ts";
import type { Collection } from "./collection";
import { slots, type PatternEngine, type Slot } from "./derive";
import { prepareImages, type Attachments } from "./images";
import {
  bands,
  matching,
  type Mapping,
  type Placement,
  type TileSet,
} from "./layout";
import { palettes } from "./palettes";
import { checkSkirt, dimensions, silk, skirt, type Skirt } from "./pleat";

export type Step = {
  at: string;
  actor: "ai" | "human";
  action: string;
  model: string | null;
  note: string | null;
};
export interface Sample {
  collection?: Collection;
  params: Skirt;
  scarf: boolean;
  color: number;
  repeat: number;
  open: number;
  mapping?: Mapping;
  placement?: Placement;
  // 回读已保存的设计时填写，设计卡优先展示设计级来源和步骤。
  refs?: Source[];
  steps?: Step[];
}

// 各分区实际使用的缩放，单位是“服装毫米 / 纹谱毫米”。
// 裙门按模板在四处摆放大小不同的主纹，不写 scale。
function transforms(
  { params, scarf, repeat, placement }: Sample,
  tile: (role: Slot) => TileSet[Slot],
) {
  const print = (role: Slot) => ({
    scale: repeat / tile(role).widthMm,
    ...(placement
      ? { rotate: placement.rotate, offset: [placement.x, placement.y] }
      : {}),
  });
  // 单独摆放的母题按长边放进指定尺寸，与 SVG 默认的 meet 一致。
  const contain = (role: Slot, size: number) =>
    size / Math.max(tile(role).widthMm, tile(role).heightMm);
  const band = Object.fromEntries(
    bands(params, scarf).map((b) => [
      b.region,
      { scale: b.height / tile("border").heightMm },
    ]),
  );
  return scarf
    ? {
        ...band,
        center: { scale: contain("main", silk.center) },
        ground: print("ground"),
        corner: { scale: contain("main", silk.border) },
      }
    : {
        ...band,
        skirt_door: {},
        pleat_face: print("ground"),
        pleat_inner: print("inner"),
      };
}

export function snapshot(sample: Sample, at: string, id: string) {
  const { params, scarf, color, open, collection, mapping = matching } = sample;
  const template = scarf ? scarfTemplate : mamian;
  const set = collection?.tiles ?? tiles[color];
  const region: Record<string, object> = transforms(
    sample,
    (role) => set[mapping[role]],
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
      id: `of_${id.replace(/^ds_/, "")}`,
      template: template.id,
      params: scarf ? scarfTemplate.defaults : params,
      patterns: mapping,
      assign: Object.fromEntries(
        Object.entries(template.slots).map(([name, slot]) => [
          name,
          { slot, ...region[name] },
        ]),
      ),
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
    // 界面附加项，回读时都可缺省：配色序号决定布底与描金线，开合度只影响示意图。
    preview: {
      ...(collection?.raster ? { attachments: collection.attachments } : {}),
      color,
      open,
    },
  };
}

type Raw = Record<string, unknown>;
function isObject(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function inRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}
function integer(v: unknown, min: number, max: number): v is number {
  return inRange(v, min, max) && Number.isInteger(v);
}

// 界面只能调褶数、褶面宽、褶深、幅宽和两条横襕的带高，其余尺寸须为模板默认值。
function readParams(v: unknown, scarf: boolean): Skirt | undefined {
  if (!isObject(v)) return;
  if (scarf)
    return Object.entries(silk).every(([k, x]) => v[k] === x)
      ? skirt
      : undefined;
  const { count, p, d, width, kneeHeight, hemHeight } = v;
  if (
    !integer(count, 5, 9) ||
    !integer(p, 24, 40) ||
    !integer(d, 12, 36) ||
    !integer(width, 1200, 2400) ||
    !inRange(kneeHeight, 20, 200) ||
    !inRange(hemHeight, 20, 200)
  )
    return;
  const next = { ...skirt, count, p, d, width, kneeHeight, hemHeight };
  const safe = { ...next, waist: dimensions(next).waist };
  if (
    checkSkirt(safe).length ||
    Object.entries(safe).some(([k, x]) => v[k] !== x)
  )
    return;
  return safe;
}

function readPlacement(entry: Raw): Placement | undefined | null {
  const { offset, rotate } = entry;
  if (offset === undefined && rotate === undefined) return;
  if (offset !== undefined && !Array.isArray(offset)) return null;
  const [x, y] = offset ?? [0, 0];
  const r = rotate ?? 0;
  return inRange(x, -80, 80) && inRange(y, -80, 80) && inRange(r, -180, 180)
    ? { x, y, rotate: r }
    : null;
}

function same(a: Placement | undefined, b: Placement | undefined) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// 按 assign[区域].slot → patterns[槽位] → wenpus[键] 取纹谱（契约草案 README）。
// 本页的排布要求同一角色的分区共用一份纹谱：方巾中心与角隅、马面裙两条横襕。
// 与内置示例逐字相同的记录按示例回读，不加载引擎；其余加载引擎，重新渲染已保存的纹谱。
export async function restore(
  loadEngine: () => Promise<PatternEngine>,
  input: unknown,
): Promise<Sample | undefined> {
  if (!isObject(input)) return;
  const { outfit, wenpus, source, steps, preview = {} } = input;
  if (!isObject(outfit) || !isObject(wenpus) || !isObject(preview)) return;
  const scarf = outfit.template === "scarf";
  if (!scarf && outfit.template !== "mamian") return;
  const template = scarf ? scarfTemplate : mamian;
  const params = readParams(outfit.params, scarf);
  const { patterns, assign } = outfit;
  if (!params || !isObject(patterns) || !isObject(assign)) return;
  const keys: Record<string, string> = {};
  const entries: Record<string, Raw> = {};
  for (const region of Object.keys(template.slots)) {
    const entry = assign[region];
    if (!isObject(entry) || typeof entry.slot !== "string") return;
    const key = patterns[entry.slot];
    if (typeof key !== "string" || !Object.hasOwn(wenpus, key)) return;
    keys[region] = key;
    entries[region] = entry;
  }
  const [face, inner] = scarf
    ? [entries.ground, undefined]
    : [entries.pleat_face, entries.pleat_inner];
  const roles: Record<Slot, string> = scarf
    ? {
        main: keys.center,
        ground: keys.ground,
        border: keys.border,
        // 方巾没有里纹分区，保留原映射以便原样回存。
        inner:
          typeof patterns.inner === "string" &&
          Object.hasOwn(wenpus, patterns.inner)
            ? patterns.inner
            : keys.ground,
      }
    : {
        main: keys.skirt_door,
        ground: keys.pleat_face,
        border: keys.knee_band,
        inner: keys.pleat_inner,
      };
  if (scarf ? keys.corner !== keys.center : keys.hem_band !== keys.knee_band)
    return;
  const placement = readPlacement(face);
  const lining = inner ? readPlacement(inner) : placement;
  if (placement === null || lining === null || !same(lining, placement)) return;
  const { color = 0, open = 74 } = preview;
  if (!integer(color, 0, palettes.length - 1) || !integer(open, 0, 100)) return;
  const refs =
    isObject(source) && Array.isArray(source.refs) ? source.refs : [];
  const sample = {
    params,
    scarf,
    color,
    open,
    placement,
    refs: refs.filter(isObject) as Source[],
    steps: Array.isArray(steps) ? (steps.filter(isObject) as Step[]) : [],
  };
  // 页面保存的记录带四个槽位键，按原键和原映射回读，排布与保存前逐字一致。
  // 其余记录按角色取纹谱，映射为一一对应。
  const direct =
    slots.every((k) => Object.hasOwn(wenpus, k)) &&
    Object.values(roles).every((key) => slots.some((k) => k === key));
  const mapping = direct ? (roles as Mapping) : matching;
  let collection: Collection | undefined;
  let set: TileSet = tiles[color];
  if (
    !direct ||
    slots.some(
      (k) =>
        JSON.stringify(wenpus[k]) !== JSON.stringify(tiles[color][k].record),
    )
  ) {
    const files = preview.attachments ?? {};
    if (
      !isObject(files) ||
      !Object.values(files).every((v) => typeof v === "string")
    )
      return;
    try {
      const engine = await loadEngine();
      const cache = new Map<string, RenderedRecord>();
      const records = {} as Record<Slot, Wenpu>;
      set = {} as TileSet;
      for (const k of slots) {
        const key = direct ? k : roles[k];
        let done = cache.get(key);
        if (!done) {
          done = await render(engine, wenpus[key], files as Attachments);
          cache.set(key, done);
        }
        records[k] = done.record;
        set[k] = done.tile;
      }
      const rendered = [...cache.values()];
      collection = {
        origin: Object.hasOwn(wenpus, "original")
          ? engine.parse(wenpus.original)
          : records.main,
        attachments: Object.assign(
          Object.create(null),
          ...rendered.map((r) => r.attachments),
        ),
        raster: rendered.some((r) => r.raster),
        tiles: set,
        records,
        changes: [],
        warnings: [],
      };
    } catch {
      return;
    }
  }
  const scale = face.scale ?? 1;
  if (!inRange(scale, 1e-6, 1e6)) return;
  const repeat = Math.round(scale * set[mapping.ground].widthMm * 1e6) / 1e6;
  if (!inRange(repeat, 40, 120)) return;
  if (inner?.scale !== undefined) {
    const width = Number(inner.scale) * set[mapping.inner].widthMm;
    if (!(Math.abs(width - repeat) <= repeat * 1e-6)) return;
  }
  return { ...sample, collection, mapping, repeat };
}

type RenderedRecord = {
  record: Wenpu;
  tile: TileSet[Slot];
  raster: boolean;
  attachments: Attachments;
};
async function render(
  engine: PatternEngine,
  input: unknown,
  files: Attachments,
): Promise<RenderedRecord> {
  const record = engine.parse(input);
  const { raster, attachments, load } = await prepareImages(record, files);
  const tile = engine.renderTile(record);
  return {
    record,
    tile: { ...tile, svg: await engine.inlineImages(tile.svg, load) },
    raster,
    attachments,
  };
}
