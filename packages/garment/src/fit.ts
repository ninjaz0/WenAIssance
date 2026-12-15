import type { Diagnostic, Wenpu } from "../../../contracts/index.ts";
import type { PatternEngine } from "./derive.ts";
import { bandMin, type Band } from "./layout.ts";

type Tile = { widthMm: number; heightMm: number };
export type BandIssue = Diagnostic & { band: Band; fit?: number };

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

// 带饰花回缩放到带高，所以纹谱尺度下的边长是 边长 × 花回高 ÷ 带高（基座 4.6）。
export function boundEdge(band: Band, tile: Tile) {
  return (band.length * tile.heightMm) / band.height;
}

// 每条带的边长不同，boundEdges 又按图层编号取值，所以每条带调一次 check。
export function checkBands(
  engine: PatternEngine,
  record: Wenpu,
  tile: Tile,
  list: Band[],
): BandIssue[] {
  const friezes = record.layers.filter((layer) => layer.type === "frieze");
  if (!friezes.length) return [];
  const s005 = (band: Band) => {
    const edge = boundEdge(band, tile);
    return engine
      .check(record, {
        boundEdges: Object.fromEntries(friezes.map((l) => [l.id, edge])),
      })
      .filter((d) => d.rule === "S005" && d.level === "error");
  };
  // 所有带饰图层的公共周期。
  const period =
    record.repeat.w /
    friezes.reduce((n, layer) => gcd(n, (layer.div ?? [1, 1])[0]), 0);
  // 在带高下限和可用空间内，取与当前带高最接近、两位小数后复查 S005 仍通过的段数。
  // 理想带高略超出范围时先取边界值，S005 允许的误差内仍可排成整数段。
  function suggest(band: Band) {
    const exact = boundEdge(band, tile) / period;
    const max = band.max ?? Number.POSITIVE_INFINITY;
    if (max < bandMin) return;
    let best: number | undefined;
    for (
      let count = Math.max(1, Math.floor(exact) - 1);
      count <= Math.ceil(exact) + 1;
      count++
    ) {
      const ideal =
        Math.round((band.length * tile.heightMm * 100) / (count * period)) /
        100;
      const height = Math.min(max, Math.max(bandMin, ideal));
      if (s005({ ...band, height }).length) continue;
      if (
        best === undefined ||
        Math.abs(height - band.height) < Math.abs(best - band.height)
      )
        best = height;
    }
    return best;
  }
  return list.flatMap((band) => {
    const found = s005(band);
    if (!found.length) return [];
    const fit = band.param ? suggest(band) : undefined;
    const hint =
      fit !== undefined
        ? `，带高可调为 ${fit} mm`
        : band.param
          ? `，${bandMin} mm 到 ${band.max} mm 之间没有合适的带高，请换用其他纹谱`
          : "，请换用其他纹谱";
    return [
      {
        ...found[0],
        message: `${band.label}长 ${Number(band.length.toFixed(2))} mm，带饰周期排不成整数段${hint}`,
        band,
        fit,
      },
    ];
  });
}
