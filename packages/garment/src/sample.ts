import mamian from "../../../data/garments/mamian.json";
import scarfTemplate from "../../../data/garments/scarf.json";
import tiles from "../../../data/garments/tiles.json";
import type { Source, Wenpu } from "../../../contracts/index.ts";
import { colorChanges, tileFits, type Collection } from "./collection";
import { slots, type PatternEngine, type Slot } from "./derive";
import { checkBands } from "./fit";
import { prepareImages, type Attachments } from "./images";
import {
  bandMin,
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
  // 回读已保存的设计时填写设计级来源和步骤。设计卡把来源与实际使用的纹谱来源合并展示。
  refs?: Source[];
  steps?: Step[];
}

type Transform = { scale?: number; rotate?: number; offset?: number[] };
// 印花分区按花回宽缩放，记录省略 scale 时为 1；其余分区按模板适配带高或尺寸。
const printRegions = new Set(["pleat_face", "pleat_inner", "ground"]);
const regionNames: Record<string, string> = {
  skirt_door: "裙门",
  pleat_face: "褶面",
  pleat_inner: "褶里",
  knee_band: "膝襕",
  hem_band: "底襕",
  center: "方巾中心",
  ground: "方巾地纹",
  border: "方巾边饰",
  corner: "方巾角隅",
};

// 各分区实际使用的缩放，单位是“服装毫米 / 纹谱毫米”。
// 裙门按模板在四处摆放大小不同的主纹，不写 scale。
function transforms(
  { params, scarf, repeat, placement }: Sample,
  tile: (role: Slot) => TileSet[Slot],
): Record<string, Transform> {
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
function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
const near = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
const short = (n: number) => Number(n.toFixed(4));

// 本页排布不了的记录抛出 Unsupported，分享页展示原因、来源和步骤。
class Unsupported extends Error {}
function need(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Unsupported(reason);
}

function isSource(v: unknown): v is Source {
  return isObject(v) && typeof v.id === "string" && typeof v.title === "string";
}
function isStep(v: unknown): v is Step {
  return (
    isObject(v) &&
    (v.actor === "ai" || v.actor === "human") &&
    typeof v.action === "string"
  );
}
// 同一来源只列一次，许可或持有方不同的分别保留。
export function mergeSources(...lists: Source[][]) {
  const seen = new Map<string, Source>();
  for (const source of lists.flat()) {
    const key = JSON.stringify([
      source.id,
      source.title,
      source.holder ?? null,
      source.license ?? null,
    ]);
    if (!seen.has(key)) seen.set(key, source);
  }
  return [...seen.values()];
}
// 未能解析的纹谱也尽量列出登记的来源。
function rawSources(record: unknown) {
  return isObject(record) && Array.isArray(record.sources)
    ? record.sources.filter(isSource)
    : [];
}

// 界面只能调褶数、褶面宽、褶深、幅宽和两条横襕的带高，其余尺寸须为模板默认值。
function readParams(v: unknown, scarf: boolean): Skirt {
  need(isObject(v), "服装方案缺少尺寸参数");
  if (scarf) {
    need(
      Object.entries(silk).every(([k, x]) => v[k] === x),
      `本页的方巾只按模板尺寸排布：边长 ${silk.side} mm、边饰 ${silk.border} mm、中心直径 ${silk.center} mm`,
    );
    return skirt;
  }
  const { count, p, d, width, waist, kneeHeight, hemHeight } = v;
  need(
    integer(count, 5, 9) &&
      integer(p, 24, 40) &&
      integer(d, 12, 36) &&
      integer(width, 1200, 2400),
    "每侧褶数、褶面宽、褶深或面料幅宽超出本页可调范围",
  );
  need(
    inRange(kneeHeight, bandMin, Number.POSITIVE_INFINITY) &&
      inRange(hemHeight, bandMin, Number.POSITIVE_INFINITY),
    `横襕带高须至少 ${bandMin} mm`,
  );
  const fixed = (["length", "door", "knee", "hem"] as const).filter(
    (k) => v[k] !== skirt[k],
  );
  need(
    !fixed.length,
    `本页的裙长、裙门宽与横襕位置只按模板默认值排布（${fixed.join("、")}）`,
  );
  need(finite(waist), "服装方案缺少腰围");
  const params = { ...skirt, count, p, d, width, waist, kneeHeight, hemHeight };
  const errors = checkSkirt(params);
  need(
    !errors.length,
    errors.map((e) => `${e.rule} · ${e.message}`).join("，"),
  );
  // 腰围按褶数推算，与工作台一致。
  return { ...params, waist: dimensions(params).waist };
}

function readTransform(entry: Raw, name: string) {
  const { scale, rotate = 0, offset = [0, 0] } = entry;
  need(
    (scale === undefined || (finite(scale) && scale > 0)) &&
      finite(rotate) &&
      Array.isArray(offset) &&
      offset.length === 2 &&
      offset.every(finite),
    `${name}的缩放、旋转或偏移不是有效数值`,
  );
  return { scale, rotate, offset: offset as [number, number] };
}

export type Restored =
  | { ok: true; sample: Sample; issues: string[] }
  | { ok: false; reason: string; name?: string; refs: Source[]; steps: Step[] };

// 按 assign[区域].slot → patterns[槽位] → wenpus[键] 取纹谱（契约草案 README）。
// 本页的排布要求同一角色的分区共用一份纹谱：方巾中心与角隅、马面裙两条横襕。
// 只渲染实际引用的纹谱；与内置示例逐字相同的记录按示例回读，不加载引擎。
// 加载引擎时对引用的纹谱运行 check 和带饰检查，错误写进 issues，设计卡据此禁用下载。
export async function restore(
  loadEngine: () => Promise<PatternEngine>,
  input: unknown,
): Promise<Restored> {
  const design = isObject(input) ? input : {};
  const steps = Array.isArray(design.steps) ? design.steps.filter(isStep) : [];
  const refs =
    isObject(design.source) && Array.isArray(design.source.refs)
      ? design.source.refs.filter(isSource)
      : [];
  try {
    need(isObject(input), "文件不是设计记录");
    return { ok: true, ...(await read(loadEngine, design, refs, steps)) };
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    const { name, wenpus } = design;
    return {
      ok: false,
      reason: error.message,
      ...(typeof name === "string" ? { name } : {}),
      refs: mergeSources(
        refs,
        ...Object.values(isObject(wenpus) ? wenpus : {}).map(rawSources),
      ),
      steps,
    };
  }
}

async function read(
  loadEngine: () => Promise<PatternEngine>,
  design: Raw,
  refs: Source[],
  steps: Step[],
) {
  const { outfit, wenpus } = design;
  need(isObject(outfit), "设计还没有服装方案");
  need(isObject(wenpus), "设计没有纹谱");
  const scarf = outfit.template === "scarf";
  need(
    scarf || outfit.template === "mamian",
    `本页暂不支持服装模板「${String(outfit.template)}」`,
  );
  const template = scarf ? scarfTemplate : mamian;
  const params = readParams(outfit.params, scarf);
  need((outfit.placement ?? null) === null, "本页暂不支持服装方案的定位点");
  const { patterns, assign } = outfit;
  need(isObject(patterns) && isObject(assign), "服装方案缺少槽位或分区指派");
  const keys: Record<string, string> = {};
  const entries: Record<string, ReturnType<typeof readTransform>> = {};
  for (const region of Object.keys(template.slots)) {
    const name = regionNames[region];
    const entry = assign[region];
    need(
      isObject(entry) && typeof entry.slot === "string",
      `${name}没有指派槽位`,
    );
    const key = patterns[entry.slot];
    need(
      typeof key === "string" && Object.hasOwn(wenpus, key),
      `${name}的槽位「${entry.slot}」没有对应的纹谱`,
    );
    keys[region] = key;
    entries[region] = readTransform(entry, name);
  }
  need(
    scarf ? keys.corner === keys.center : keys.hem_band === keys.knee_band,
    scarf
      ? "本页的方巾角隅须与中心使用同一份纹谱"
      : "本页的膝襕与底襕须使用同一份纹谱",
  );
  const roles: Record<Slot, string> = scarf
    ? // 方巾没有褶里，里纹角色只占位，不另行读取。
      {
        main: keys.center,
        ground: keys.ground,
        border: keys.border,
        inner: keys.ground,
      }
    : {
        main: keys.skirt_door,
        ground: keys.pleat_face,
        border: keys.knee_band,
        inner: keys.pleat_inner,
      };
  // preview 是界面附加项，无效时用默认值；附图只在引用它的纹谱渲染时校验。
  const preview = isObject(design.preview) ? design.preview : {};
  const color = integer(preview.color, 0, palettes.length - 1)
    ? preview.color
    : 0;
  const open = integer(preview.open, 0, 100) ? preview.open : 74;
  const files: Attachments = Object.create(null);
  if (isObject(preview.attachments))
    for (const [file, value] of Object.entries(preview.attachments))
      if (typeof value === "string") files[file] = value;

  const used = [...new Set(Object.values(roles))];
  const isSlot = (key: string): key is Slot =>
    (slots as readonly string[]).includes(key);
  // 键都是槽位名时按原键和原映射回读，排布与保存前逐字一致；否则按角色取纹谱。
  const direct = used.every(isSlot);
  const mapping = direct ? (roles as Mapping) : matching;
  const builtin =
    direct &&
    used.every(
      (key) =>
        JSON.stringify(wenpus[key]) ===
        JSON.stringify(tiles[color][key as Slot].record),
    );
  let set: TileSet = tiles[color];
  let collection: Collection | undefined;
  let engine: PatternEngine | undefined;
  const issues = new Set<string>();
  if (!builtin) {
    engine = await loadEngine().catch(() => {
      throw new Unsupported("纹谱引擎加载失败，请刷新后重试");
    });
    const rendered = new Map<string, RenderedRecord>();
    for (const key of used) {
      try {
        rendered.set(key, await render(engine, wenpus[key], files));
      } catch (error) {
        throw new Unsupported(
          `纹谱「${key}」无法读取：${error instanceof Error ? error.message : "格式不正确"}`,
        );
      }
    }
    const records = {} as Record<Slot, Wenpu>;
    set = {} as TileSet;
    // 直接映射时未被引用的槽位不参与排布，用主纹占位，也不列换色。
    const placeholder = (slot: Slot) => direct && !used.includes(slot);
    for (const slot of slots) {
      const key = placeholder(slot) ? roles.main : direct ? slot : roles[slot];
      const done = rendered.get(key) as RenderedRecord;
      records[slot] = done.record;
      set[slot] = done.tile;
    }
    for (const [key, { record, tile }] of rendered) {
      need(tileFits(tile), `纹谱「${key}」的花回长宽比超出演示范围`);
      for (const d of engine.check(record))
        if (d.level === "error") issues.add(`${d.rule} · ${d.message}`);
    }
    // 保存了原谱时按原谱与各槽位纹谱的色值差异说明派生；原谱读不出时按未派生的纹谱展示。
    let origin = records[mapping.main];
    let derived = false;
    const changes = Object.fromEntries(
      slots.map((slot) => [slot, [] as string[]]),
    ) as Record<Slot, string[]>;
    if (Object.hasOwn(wenpus, "original")) {
      try {
        const parsed = engine.parse(wenpus.original);
        for (const slot of slots)
          if (!placeholder(slot))
            changes[slot] = colorChanges(engine, parsed, records[slot]);
        origin = parsed;
        derived = true;
      } catch {
        for (const slot of slots) changes[slot] = [];
      }
    }
    const all = [...rendered.values()];
    collection = {
      origin,
      derived,
      attachments: Object.assign(
        Object.create(null),
        ...all.map((r) => r.attachments),
      ),
      raster: all.some((r) => r.raster),
      tiles: set,
      records,
      changes,
      warnings: [],
    };
  }

  const faceRegion = scarf ? "ground" : "pleat_face";
  const faceName = regionNames[faceRegion];
  const face = entries[faceRegion];
  const repeat =
    Math.round((face.scale ?? 1) * set[mapping.ground].widthMm * 1e6) / 1e6;
  need(
    inRange(repeat, 40, 120),
    `${faceName}花回宽 ${short(repeat)} mm，本页可调范围为 40–120 mm`,
  );
  const [x, y] = face.offset;
  need(
    inRange(face.rotate, -180, 180) &&
      inRange(x, -80, 80) &&
      inRange(y, -80, 80),
    `${faceName}的位置超出本页可调范围（旋转 ±180°，偏移 ±80 mm）`,
  );
  const placement: Placement = { x, y, rotate: face.rotate };
  const sample: Sample = {
    params,
    scarf,
    color,
    open,
    repeat,
    placement,
    mapping,
    collection,
    refs,
    steps,
  };
  // 记录里写明的变换都要与本页的排布一致，否则如实说明暂不支持。
  const expected = transforms(sample, (role) => set[mapping[role]]);
  for (const region of Object.keys(template.slots)) {
    const name = regionNames[region];
    const got = entries[region];
    const want = expected[region];
    const print = printRegions.has(region);
    const scale = got.scale ?? (print ? 1 : want.scale);
    if (want.scale === undefined)
      need(scale === undefined, `${name}按模板摆放主纹，不支持写明缩放`);
    else
      need(
        scale !== undefined && near(scale, want.scale),
        print
          ? `${name}与${faceName}的花回宽须相同（${short(repeat)} mm）`
          : `${name}的缩放须为模板值 ${short(want.scale)}，记录为 ${short(scale ?? 1)}`,
      );
    const [wx, wy] = want.offset ?? [0, 0];
    need(
      near(got.rotate, want.rotate ?? 0) &&
        near(got.offset[0], wx) &&
        near(got.offset[1], wy),
      print
        ? `${name}的旋转和偏移须与${faceName}相同`
        : `${name}按模板摆放，不支持旋转或偏移`,
    );
  }
  if (engine && collection)
    for (const d of checkBands(
      engine,
      collection.records[mapping.border],
      set[mapping.border],
      bands(params, scarf),
    ))
      issues.add(`${d.rule} · ${d.message}`);
  return { sample, issues: [...issues] };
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

// 设计卡用到的纹谱：方巾没有褶里。
export function usedSlots({ scarf, mapping = matching }: Sample) {
  const roles = scarf ? slots.filter((k) => k !== "inner") : slots;
  return [...new Set(roles.map((role) => mapping[role]))];
}
