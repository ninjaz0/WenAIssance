import type { Wenpu, Op, Diagnostic } from "../../../contracts/index.ts";
export const slots = ["main", "ground", "border", "inner"] as const;
export type Slot = (typeof slots)[number];
export type Colors = {
  base: string;
  light: string;
  inner: string;
  petal: string;
  gold: string;
  name: string;
};
export interface PatternEngine {
  parse(input: unknown): Wenpu;
  applyOps(
    source: Wenpu,
    ops: Op[],
    meta: { actor: "human"; note: string },
  ): Wenpu;
  check(w: Wenpu, ctx?: { boundEdges?: Record<string, number> }): Diagnostic[];
  diff(a: Wenpu, b: Wenpu): { text: string }[];
  renderTile(w: Wenpu): { svg: string; widthMm: number; heightMm: number };
  inlineImages(
    svg: string,
    load?: (url: string) => Promise<Blob>,
  ): Promise<string>;
}

// 这一套配方对应 generators.json 中已命名的花、回纹和图层。
// 其它纹谱须先由工作台提供对应的母题绑定。
export function deriveSet(
  engine: PatternEngine,
  source: Wenpu,
  colors: Colors,
) {
  const { base, light, inner, petal, gold } = colors;
  const recipes = {
    main: [12, 74, base, gold, petal],
    ground: [8, 46, base, light, gold],
    border: [6, 38, inner, gold, base],
    inner: [5, 56, inner, petal, gold],
  } as const;
  return slots.map((slot) => {
    const [n, size, bg, ink, paper] = recipes[slot];
    const ops: Op[] = [
      { op: "set_color", color: "ground", hex: bg.toUpperCase() },
      { op: "set_color", color: "ink", hex: ink.toUpperCase() },
      { op: "set_color", color: "paper", hex: paper.toUpperCase() },
      {
        op: "add_layer",
        index: 0,
        def: { id: "cloth", type: "fill", color: "ground" },
      },
      { op: "set_gen_param", motif: "flower", params: { n, layers: 2 } },
      { op: "transform_item", layer: "main", index: 0, size },
    ];
    if (slot === "main")
      ops.push({ op: "remove_item", layer: "main", index: 1 });
    else
      ops.push({
        op: "transform_item",
        layer: "main",
        index: 1,
        at: slot === "border" ? [0, 0.5] : [0, 0],
        size: slot === "border" ? 26 : 18,
      });
    const next = engine.applyOps(
      {
        ...source,
        id: `${source.id}_${slot}`,
        name: `${colors.name} · ${slot}`,
        provenance: { ...source.provenance, parent: source.id },
      },
      ops,
      { actor: "human", note: `按${colors.name}配方生成 ${slot}` },
    );
    const diagnostics = engine.check(next);
    if (diagnostics.some((d) => d.level === "error"))
      throw Error(JSON.stringify(diagnostics));
    return {
      slot,
      next,
      diagnostics,
      changes: engine.diff(source, next).map((change) => change.text),
    };
  });
}
