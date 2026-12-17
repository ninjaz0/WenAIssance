import type { Item, Motif, Op, Wenpu } from "@wenaissance/contracts";
import { parse } from "@wenaissance/wenpu";

function generator(gen: string, params: Record<string, unknown> = {}): Motif {
  return { kind: "gen", gen, params, fills: ["ink", "gold", "leaf"] };
}

function vector(
  [fill, d]: [string, string],
  ...paths: [string, string][]
): Motif {
  return {
    kind: "path",
    viewBox: [0, 0, 100, 100],
    paths: [{ fill, d }, ...paths.map(([fill, d]) => ({ fill, d }))],
  };
}

// kb-entry 没有图形字段。只按编号取图，矢量为本配方的简化绘制，不引用文物图像。
export const motifs = new Map<string, Motif>([
  ["baoxiang", generator("rosette", { n: 8, layers: 3 })],
  ["meander", generator("meander", { turns: 2 })],
  ["wan", generator("wan")],
  [
    "tortoise",
    generator("tortoise", { double: true, ornament: "dot", stroke: 6 }),
  ],
  [
    "longevity",
    vector(
      [
        "ink",
        "M16 12H84V19H16ZM21 26H79V33H21ZM9 40H91V48H9ZM44 4H54Q50 59 11 80L6 73Q41 49 44 4Z",
      ],
      [
        "ink",
        "M31 57H90V65H31ZM65 49H74V87Q74 95 65 95H51L48 87H63Q65 87 65 85ZM39 66L53 79L46 85L33 72Z",
      ],
    ),
  ],
  [
    "peony",
    vector(
      ["leaf", "M49 85Q19 97 4 72Q31 66 49 85ZM51 85Q81 97 96 72Q69 66 51 85Z"],
      [
        "ink",
        "M50 81Q18 81 9 61Q-4 53 8 41Q2 22 23 23Q22 4 43 13Q54 0 66 14Q86 8 85 28Q105 31 92 49Q99 70 75 71Q64 83 50 81Z",
      ],
      [
        "gold",
        "M13 43Q28 42 35 55Q55 41 67 54Q76 34 89 38Q79 43 73 61Q49 80 27 60ZM25 26Q44 18 48 31Q68 13 78 31Q68 25 53 43Q43 32 25 26Z",
      ],
      ["ink", "M37 59Q53 47 64 58Q50 64 37 59Z"],
    ),
  ],
  [
    "pomegranate",
    vector(
      [
        "ink",
        "M38 25L29 7L45 13L50 2L56 13L71 7L62 25C107 38 95 96 50 96C5 96 -7 38 38 25Z",
      ],
      ["paper", "M50 33C80 33 90 84 50 87C10 84 20 33 50 33Z"],
      [
        "ink",
        "M50 39Q34 53 50 58Q66 53 50 39ZM35 55Q25 71 42 71Q48 58 35 55ZM65 55Q75 71 58 71Q52 58 65 55ZM50 62Q36 77 50 81Q64 77 50 62Z",
      ],
    ),
  ],
]);

function disc(radius: number) {
  return `M${50 - radius} 50A${radius} ${radius} 0 1 0 ${50 + radius} 50A${radius} ${radius} 0 1 0 ${50 - radius} 50Z`;
}

export function blank(wish: string, colors: string[]): Wenpu {
  // 兼容局域网 HTTP，不依赖仅在安全上下文可用的 randomUUID。
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  return parse({
    version: "0.1",
    unit: "mm",
    id: `wp_${id}`,
    name: `以意生纹 · ${wish}`,
    sources: [],
    motifs: {},
    repeat: { w: 160, h: 160 },
    palette: ["paper", "ink", "leaf", "gold"].map((id, i) => ({
      id,
      hex: colors[i],
    })),
    layers: [{ type: "fill", id: "paper", color: "paper" }],
    provenance: { parent: null, ai: [], human: [], ops: [] },
  });
}

export function recipe(ids: string[], size: number): Op[] {
  const [center, border = center, ground = center] = ids;
  const ops: Op[] = [
    { op: "set_repeat", w: size, h: size },
    { op: "set_craft", craft: { process: "rotary", screen_mm: 640 } },
  ];
  for (const id of ids) {
    const def = motifs.get(id);
    if (!def) throw new Error("所选条目尚未绑定图形。");
    ops.push({ op: "replace_motif", motif: id, def: { ...def, kb: id } });
  }
  // 版式装饰不附会寓意。先铺淡地，再压上下两道边饰，最后用花瓣与同心圆托起主纹。
  const decorations = {
    band: vector(
      ["leaf", "M0 4H100V96H0Z"],
      [
        "gold",
        "M0 8H100V10H0ZM0 90H100V92H0ZM0 42L5 50L0 58ZM100 42L95 50L100 58Z",
      ],
    ),
    petals: {
      ...generator("rosette", { n: 16, layers: 2 }),
      fills: ["leaf", "gold", "ink"],
    },
    backing: vector(["paper", disc(50)]),
    medallion: vector(
      ["gold", disc(50)],
      ["leaf", disc(48)],
      ["paper", disc(45)],
      ["gold", disc(43)],
      ["paper", disc(42)],
    ),
  };
  for (const [motif, def] of Object.entries(decorations))
    ops.push({ op: "replace_motif", motif, def });
  ops.push(
    {
      op: "add_layer",
      def: {
        type: "wallpaper",
        id: "ground",
        group: "p1",
        div: [6, 1],
        opacity: 0.2,
        items: [0.18, 0.34, 0.5, 0.66, 0.82].map<Item>((y) => ({
          motif: ground,
          at: [0.5, y],
          size: size * 0.08,
        })),
      },
    },
    {
      op: "add_layer",
      def: {
        type: "frieze",
        id: "border",
        group: "p1",
        div: [10, 1],
        items: [0.06, 0.94].flatMap<Item>((y) => [
          { motif: "band", at: [0.5, y], size: size * 0.101 },
          {
            motif: border,
            at: [0.5, y],
            size: size * 0.063,
            fills: ["gold", "paper", "gold", "paper"],
          },
        ]),
      },
    },
    // C1 保持寿字等有方向的图形正立。放射状外瓣由 rosette 生成器展开。
    {
      op: "add_layer",
      def: {
        type: "rosette",
        id: "main",
        group: "C1",
        items: [
          { motif: "backing", at: [0.5, 0.5], size: size * 0.75 },
          { motif: "petals", at: [0.5, 0.5], size: size * 0.75 },
          { motif: "medallion", at: [0.5, 0.5], size: size * 0.41 },
          { motif: center, at: [0.5, 0.5], size: size * 0.29 },
        ],
      },
    },
  );
  return ops;
}
