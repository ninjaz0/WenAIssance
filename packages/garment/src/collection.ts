import { prepareImages, type Attachments } from "./images.ts";
import type { Wenpu } from "../../../contracts/index.ts";
import { slots, type Slot, type PatternEngine, type Colors } from "./derive.ts";
import type { TileSet } from "./layout.ts";

export type Collection = {
  origin: Wenpu;
  attachments: Attachments;
  raster: boolean;
  tiles: TileSet;
  records: Record<Slot, Wenpu>;
  changes: string[];
  warnings: string[];
};

// 保留原谱的群、图层、实例和色号引用。四个槽位分别选择一组同色系的色值。
export async function coordinate(
  engine: PatternEngine,
  input: unknown,
  palette: Colors,
  files: Attachments = {},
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
  const changes: string[] = [];
  const background = origin.layers.find((l) => l.type === "fill");
  for (const slot of slots) {
    const colors = recipes[slot];
    const order = origin.palette.map((c) => c.id);
    if (background)
      order.sort(
        (a, b) =>
          Number(b === background.color) - Number(a === background.color),
      );
    const ops = order.map((color, i) => ({
      op: "set_color" as const,
      color,
      hex: colors[(i + (background ? 0 : 1)) % colors.length].toUpperCase(),
    }));
    const next = engine.applyOps(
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
    if (
      ![tile.widthMm, tile.heightMm].every(
        (n) => Number.isFinite(n) && n > 0,
      ) ||
      Math.max(tile.widthMm / tile.heightMm, tile.heightMm / tile.widthMm) > 16
    )
      throw Error("花回长宽比超出演示范围");
    records[slot] = next;
    tiles[slot] = { ...tile, svg: await engine.inlineImages(tile.svg, load) };
    if (slot === "main")
      changes.push(
        ...engine
          .diff(origin, next)
          .filter((d) => d.text.includes("色值"))
          .map((d) => d.text),
      );
  }
  return {
    origin,
    attachments,
    raster,
    records,
    tiles,
    changes,
    warnings: [...warnings],
  };
}
