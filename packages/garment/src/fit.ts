import type { Diagnostic, Wenpu } from "../../../contracts/index.ts";
import type { PatternEngine } from "./derive.ts";
import type { Band } from "./layout.ts";

type Tile = { widthMm: number; heightMm: number };
export type BandIssue = Diagnostic & { band: Band; fit: number };

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

// 带饰花回缩放到带高，所以纹谱尺度下的边长是 边长 × 花回高 ÷ 带高（基座 4.6）。
export function boundEdge(band: Band, tile: Tile) {
  return (band.length * tile.heightMm) / band.height;
}

// 每条带的边长不同，boundEdges 又按图层编号取值，所以每条带调一次 check。
// fit 是让所有带饰图层都排满整数段的最近带高，保留两位小数。
export function checkBands(
  engine: PatternEngine,
  record: Wenpu,
  tile: Tile,
  list: Band[],
): BandIssue[] {
  const friezes = record.layers.filter((layer) => layer.type === "frieze");
  if (!friezes.length) return [];
  const period =
    record.repeat.w /
    friezes.reduce((n, layer) => gcd(n, (layer.div ?? [1, 1])[0]), 0);
  return list.flatMap((band) => {
    const edge = boundEdge(band, tile);
    const boundEdges = Object.fromEntries(friezes.map((l) => [l.id, edge]));
    const found = engine
      .check(record, { boundEdges })
      .filter((d) => d.rule === "S005" && d.level === "error");
    if (!found.length) return [];
    const count = Math.max(1, Math.round(edge / period));
    const fit =
      Math.round((band.length * tile.heightMm * 100) / (count * period)) / 100;
    return [
      {
        ...found[0],
        message: `${band.label}长 ${Number(band.length.toFixed(2))} mm，带饰周期排不成整数段${band.param ? `，带高可调为 ${fit} mm` : "，请换用其他纹谱"}`,
        band,
        fit,
      },
    ];
  });
}
