import type { Wenpu } from "../../../contracts/index.ts";
import { type Colors, type PatternEngine, type Slot, slots } from "./derive.ts";
import { type Attachments, prepareImages } from "./images.ts";
import type { TileSet } from "./layout.ts";

export type Collection = {
  origin: Wenpu;
  // 由原谱换色派生时为 true；回读时没有保存原谱则按各纹谱原有配色展示。
  derived: boolean;
  attachments: Attachments;
  raster: boolean;
  tiles: TileSet;
  records: Record<Slot, Wenpu>;
  // 各槽位相对原谱的色值变化。设计卡展示主纹所用槽位的那一份。
  changes: Record<Slot, string[]>;
  warnings: string[];
};

export function colorChanges(engine: PatternEngine, from: Wenpu, to: Wenpu) {
  return engine
    .diff(from, to)
    .filter((d) => d.text.includes("色值"))
    .map((d) => d.text);
}

const maxRatio = 16;
// 花回宽高须为正数，长宽比不超过 16:1，否则排布无法演示。没有问题时返回 undefined。
export function tileProblem({ widthMm, heightMm }: TileSet[Slot]) {
  if (![widthMm, heightMm].every((n) => Number.isFinite(n) && n > 0))
    return "花回宽高须为正数";
  const ratio = Math.max(widthMm / heightMm, heightMm / widthMm);
  if (ratio > maxRatio) {
    // 刚过上限时逐位加精度，免得显示成上限本身。
    let shown = Number(ratio.toFixed(2));
    for (let digits = 3; shown <= maxRatio && digits <= 15; digits++)
      shown = Number(ratio.toFixed(digits));
    return `花回长宽比为 ${shown}:1，超出演示范围（不超过 ${maxRatio}:1）`;
  }
}

type Layer = Wenpu["layers"][number];
// 完全透明的底色层不遮挡布底，不算底色。
function visibleFill(layer: Layer): layer is Extract<Layer, { type: "fill" }> {
  return layer.type === "fill" && (layer.opacity ?? 1) > 0;
}

// 保留原谱的群、图层、实例和色号引用。四个槽位分别选择一组同色系的色值。
export async function coordinate(
  engine: PatternEngine,
  input: unknown,
  palette: Colors,
  files: Attachments = {},
  preserve = false,
): Promise<Collection> {
  const origin = engine.parse(input);
  const { attachments, raster, load } = await prepareImages(origin, files);
  const { base, light, petal, inner, gold } = palette;
  const recipes = {
    main: [base, gold, petal, light],
    ground: [base, light, gold, petal],
    inner: [inner, petal, gold, base],
    border: [inner, gold, base, light],
  };
  const tiles = {} as TileSet;
  const records = {} as Record<Slot, Wenpu>;
  const warnings = new Set<string>();
  const changes = {} as Record<Slot, string[]>;
  const background = origin.layers.find(visibleFill)?.color;
  const inks = origin.palette.filter((c) => c.id !== background);
  // 有底色层时底色用配方第一色，线色避开它；没有时透出布底，线色避开布底。
  const choices = Object.fromEntries(
    slots.map((slot) => {
      const colors = recipes[slot].map((hex) => hex.toUpperCase());
      const ground = background ? colors[0] : base.toUpperCase();
      const candidates = (background ? colors.slice(1) : colors).filter(
        (hex) => hex !== ground,
      );
      return [slot, { ground, inks: [...new Set(candidates)] }];
    }),
  ) as Record<Slot, { ground: string; inks: string[] }>;
  const fewest = Math.min(...slots.map((slot) => choices[slot].inks.length));
  if (!preserve && inks.length > fewest)
    warnings.add(
      `原谱除底色外有 ${inks.length} 种颜色，配色只有 ${fewest} 种，部分图层会同色`,
    );
  for (const slot of slots) {
    if (preserve && slot !== "main") {
      records[slot] = origin;
      tiles[slot] = tiles.main;
      changes[slot] = [];
      continue;
    }
    const { ground, inks: candidates } = choices[slot];
    const ops = origin.palette.map((c) => ({
      op: "set_color" as const,
      color: c.id,
      hex:
        c.id === background
          ? ground
          : candidates[inks.indexOf(c) % candidates.length],
      name: null,
      approx: false,
    }));
    const next = preserve
      ? origin
      : engine.applyOps(
          {
            ...origin,
            id: `${origin.id}_${slot}`,
            name: `${origin.name} · ${palette.name}`,
            provenance: { ...origin.provenance, parent: origin.id },
          },
          ops,
          { actor: "human", note: `选择${palette.name}配色 · ${slot}` },
        );
    for (const d of engine.check(next)) {
      if (d.level === "error") throw Error(`${d.rule} · ${d.message}`);
      if (d.level === "warning") warnings.add(`${d.rule} · ${d.message}`);
    }
    const tile = engine.renderTile(next);
    const problem = tileProblem(tile);
    if (problem) throw Error(problem);
    records[slot] = next;
    tiles[slot] = { ...tile, svg: await engine.inlineImages(tile.svg, load) };
    changes[slot] = colorChanges(engine, origin, next);
  }
  return {
    origin,
    derived: !preserve,
    attachments,
    raster,
    records,
    tiles,
    changes,
    warnings: [...warnings],
  };
}
