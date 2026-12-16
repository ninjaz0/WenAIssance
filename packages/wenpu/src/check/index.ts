import limits from "../../limits.json" with { type: "json" };
import type {
  Wenpu,
  CheckContext,
  Diagnostic,
  PatternLayer,
} from "../types.ts";
import { groups } from "../symmetry/index.ts";
import { copies, layout, placement, shapeResolver } from "../render/expand.ts";
import { scanner } from "./scan.ts";
import { overlaps } from "./overlap.ts";
import { references, provenance } from "./references.ts";
import type { Report } from "./references.ts";

function correction(length: number, period: number) {
  const n = Math.max(1, Math.round(length / period));
  return Math.abs(length - period * n) > (0.001 + Number.EPSILON) * length
    ? length / n
    : null;
}
function structure(
  layer: PatternLayer,
  path: string,
  w: Wenpu,
  ctx: CheckContext,
  report: Report,
) {
  const [nx, ny] = layer.div ?? [1, 1];
  const { w: width, h: height } = w.repeat;
  if (layer.type === "wallpaper") {
    const { ratio, centered } = groups[layer.group];
    if (ratio) {
      const target = (ratio * width) / nx;
      if (Math.abs(height / ny - target) > target * (0.001 + Number.EPSILON))
        report(
          "S001",
          "error",
          "/repeat/w",
          `图层「${layer.id}」的 ${layer.group} 要求单元高宽比为 ${ratio.toFixed(4)}，请调整花回宽度`,
          (height * nx) / (ny * ratio),
        );
    }
    if (layer.centered && centered === "forbidden")
      report(
        "S001",
        "error",
        `${path}/centered`,
        `${layer.group} 不允许带心，请关闭带心`,
        false,
      );
  }
  if (layer.type === "frieze") {
    if (layer.centered && ny % 2)
      report(
        "S001",
        "error",
        `${path}/centered`,
        "带心带饰需要偶数行，请关闭带心或调整行数",
        false,
      );
    const edge = ctx.boundEdges?.[layer.id];
    if (typeof edge === "number" && Number.isFinite(edge) && edge > 0) {
      const period = correction(edge, width / nx);
      if (period !== null)
        report(
          "S005",
          "error",
          "/repeat/w",
          `图层「${layer.id}」的周期不能整除绑定边长 ${edge} 毫米`,
          { period, repeat: { w: period * nx } },
        );
    }
  }
}
export function check(w: Wenpu, ctx: CheckContext = {}): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const report: Report = (rule, level, path, message, suggest = null) => {
    diagnostics.push({ rule, level, message, path, suggest });
  };
  references(w, ctx, report);
  provenance(w.provenance, report);
  const craft = w.craft ?? {},
    dpi = craft.dpi ?? 300;
  const used = new Set<string>();
  const palette = new Map(w.palette.map((c) => [c.id, c.hex]));
  const { w: width, h: height } = w.repeat;
  const resolve = shapeResolver(w, palette);
  const scan = scanner(w);
  let hasPattern = false;
  w.layers.forEach((layer, i) => {
    const opacity = layer.opacity ?? 1;
    if (layer.type === "fill") {
      const hex = palette.get(layer.color);
      if (hex && opacity) used.add(hex);
      return;
    }
    hasPattern = true;
    const path = `/layers/${i}`;
    structure(layer, path, w, ctx, report);
    if (!layer.items.length) return;
    const cell = layout(layer, w.repeat);
    const count = cell.count * layer.items.length;
    if (count > limits.maxCellInstances)
      report(
        "S006",
        "warning",
        `${path}/items`,
        `单元展开为 ${count} 个实例，超过 ${limits.maxCellInstances} 个，请减少实例或降低群阶`,
      );
    layer.items.forEach((item, j) => {
      const base = `${path}/items/${j}`;
      if (!Object.hasOwn(w.motifs, item.motif)) return;
      const motif = w.motifs[item.motif];
      if (motif.kind === "raster" && motif.px[0] / item.size < dpi / 25.4) {
        report(
          "C004",
          "warning",
          `${base}/size`,
          `位图分辨率低于 ${dpi} dpi，请缩小宽度`,
          (motif.px[0] * 25.4) / dpi,
        );
      }
      const shape = resolve(item);
      if (!shape) return;
      const matrix = placement(item, shape, cell);
      if (overlaps(cell, matrix, shape))
        report(
          "S003",
          "warning",
          `${base}/at`,
          "实例与自身对称像重叠超过 50%，请移动或缩小实例",
        );
      if (!opacity) return;
      for (const color of shape.colors) if (color !== "none") used.add(color);
      for (const copy of copies(cell, matrix, shape, {
        left: 0,
        right: width,
        top: 0,
        bottom: height,
      }))
        scan.draw(shape, copy);
    });
    scan.finishLayer(opacity);
  });
  const coverage = scan.coverage();
  if (hasPattern && (coverage < 0.05 || coverage > 0.95))
    report(
      "S004",
      "warning",
      "/layers",
      `非底色覆盖率为 ${(coverage * 100).toFixed(1)}%，请${coverage < 0.05 ? "增加" : "降低"}密度`,
    );
  if (craft.max_colors && used.size > craft.max_colors)
    report(
      "C001",
      "error",
      "/palette",
      `实际使用 ${used.size} 色，超过 ${craft.max_colors} 色的工艺上限`,
    );
  if (craft.process === "rotary") {
    const screen = craft.screen_mm ?? 640;
    const corrected = correction(screen, height);
    if (corrected !== null)
      report(
        "C002",
        "error",
        "/repeat/h",
        `花回高度不能整除圆网周长 ${screen} 毫米`,
        corrected,
      );
  }
  if (craft.min_line_mm) {
    const minimum = scan.minimum();
    if (minimum < craft.min_line_mm)
      report(
        "C003",
        "warning",
        "/craft/min_line_mm",
        `估计最小线宽或间隙为 ${minimum.toFixed(3)} 毫米，小于工艺下限 ${craft.min_line_mm} 毫米`,
      );
  }
  return diagnostics;
}
