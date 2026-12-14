import type { PatternLayer, Wenpu } from "../types.ts";
export function sample(
  layer: PatternLayer = {
    type: "wallpaper",
    group: "p1",
    id: "a",
    items: [{ motif: "f", at: [0.5, 0.5], size: 12 }],
  },
): Wenpu {
  return {
    version: "0.1",
    id: "wp_test",
    name: "手性母题",
    unit: "mm",
    repeat: { w: 40, h: 40 },
    palette: [{ id: "black", hex: "#000000" }],
    sources: [],
    motifs: {
      f: {
        kind: "path",
        viewBox: [0, 0, 10, 10],
        paths: [{ d: "M0 0H10V2H3V4H7V6H3V10H0Z", fill: "black" }],
      },
    },
    layers: [layer],
    provenance: { parent: null, ops: [], ai: [], human: [] },
  };
}
