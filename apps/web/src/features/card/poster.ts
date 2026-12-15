import { styles } from "../../../../../packages/garment/src/styles";
import { matching } from "../../../../../packages/garment/src/layout";
import { palettes } from "../../../../../packages/garment/src/palettes";
import { dimensions, silk } from "../../../../../packages/garment/src/pleat";
import type { Sample } from "../../../../../packages/garment/src/sample";
import { download, markedPng } from "../garment/export";

export function describe({
  style,
  params,
  open,
  color,
  repeat,
  mapping = matching,
  collection,
}: Sample) {
  const palette = palettes[color];
  const motif = collection
    ? { main: "主色版", ground: "底色版", border: "边饰版", inner: "里色版" }
    : {
        main: "十二瓣团花",
        ground: "八瓣团花",
        inner: "五瓣团花",
        border: "六瓣回纹花带",
      };
  const title = `${palette.name} · ${styles[style].name}`;
  const dimensionsText =
    style === "pleated" || style === "shawl"
      ? `展开 ${styles[style].defaults.width} × ${styles[style].defaults.length} mm`
      : style === "scarf"
        ? `边长 ${silk.side} mm · 边饰 ${silk.border} mm`
        : `展开 ${dimensions(params).used} × ${params.length} mm · 褶深 ${params.d} mm`;
  const details =
    style === "pleated"
      ? `全围 ${styles.pleated.defaults.folds} 褶，开合度 ${open}%。`
      : style === "shawl"
        ? "两端对称排花，沿长边垂落。"
        : style === "scarf"
          ? `中心直径 ${silk.center} mm，四角与中心使用同一母题。`
          : `每侧 ${params.count} 褶，推算腰围 ${params.waist} mm，开合度 ${open}%。`;
  const slots = [
    `主纹 · ${motif[mapping.main]}`,
    `地纹 · ${motif[mapping.ground]}`,
    `边饰 · ${motif[mapping.border]}`,
  ];
  if (style === "mamian") slots.push(`里纹 · ${motif[mapping.inner]}`);
  const colors = [
    palette.base,
    palette.light,
    palette.inner,
    palette.petal,
    palette.gold,
  ].map((hex) => hex.toUpperCase());
  const tile = collection?.tiles[mapping.ground];
  const height = tile
    ? Number(((repeat * tile.heightMm) / tile.widthMm).toFixed(2))
    : repeat;
  return {
    title,
    colors,
    slots,
    details,
    measure: `${dimensionsText} · 花回 ${repeat} × ${height} mm`,
  };
}

export async function savePoster(hero: HTMLCanvasElement, sample: Sample) {
  const { title, colors, slots, details, measure } = describe(sample);
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1350;
  const c = canvas.getContext("2d");
  if (!c) throw Error("无法生成设计卡");
  const ink = "#233d39",
    accent = "#a33824",
    paper = "#f7f5ed",
    line = "#d8d7ca";
  const text = (
    value: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    heading = false,
  ) => {
    c.fillStyle = color;
    c.font = heading
      ? `600 ${size}px "Songti SC","SimSun",serif`
      : `${size}px "PingFang SC","Microsoft YaHei",sans-serif`;
    c.fillText(value, x, y, 1860 - x);
  };
  c.fillStyle = paper;
  c.fillRect(0, 0, 1920, 1350);
  c.fillStyle = accent;
  c.fillRect(0, 0, 1920, 9);
  c.fillStyle = "#fffef9";
  c.fillRect(885, 9, 1035, 1341);
  c.fillStyle = line;
  c.fillRect(0, 140, 1920, 2);
  c.fillRect(0, 1210, 1920, 2);
  text("纹 艺 复 兴", 78, 94, 44, ink, true);
  text("服装纹样设计卡　／　数字试样", 1390, 91, 30);
  c.drawImage(hero, 22, 170, 840, 1000);
  text(title, 970, 276, 78, ink, true);
  for (const [i, hex] of colors.entries()) {
    const x = 970 + i * 171;
    c.fillStyle = hex;
    c.fillRect(x, 343, 159, 63);
    text(hex, x, 449, 24);
  }
  text("纹样与结构", 970, 559, 40, ink, true);
  text(measure, 970, 628, 31);
  text(details, 970, 684, 31);
  slots.forEach((slot, i) => {
    text(slot, 970 + (i % 2) * 430, 763 + Math.floor(i / 2) * 54, 30);
  });
  text("来源与制作", 970, 952, 40, ink, true);
  const original = sample.collection?.origin;
  text(
    original
      ? `沿用「${original.name.slice(0, 16)}」的结构与母题，${sample.collection?.raster ? "位图保留原色" : "派生配色"}。`
      : "沿用「回纹与团花」示例的母题，调整花形、密度和配色。",
    970,
    1017,
    29,
  );
  text("AI 辅助编写配方、代码与说明，浏览器按参数排布。", 970, 1073, 29);
  const ref = original?.sources[0];
  text(
    original
      ? ref
        ? `来源 · ${ref.title.slice(0, 16)}　许可 · ${(ref.license ?? "待确认").slice(0, 10)}`
        : "原纹谱未登记来源与许可。"
      : "未引用馆藏图像，未经实物打样。",
    970,
    1129,
    29,
  );
  text("WenAIssance", 78, 1295, 33, ink, true);
  text("AI 辅助设计", 1644, 1296, 34, accent, true);
  download(
    await markedPng(canvas, `${title} · ${measure} · AI 辅助设计`),
    "design-card.png",
  );
}
