import { materials } from "../../../../../packages/garment/src/materials";
import { styles } from "../../../../../packages/garment/src/styles";
import { matching } from "../../../../../packages/garment/src/layout";
import { palettes } from "../../../../../packages/garment/src/palettes";
import { dimensions, silk } from "../../../../../packages/garment/src/pleat";
import type { Source } from "../../../../../contracts/index";
import type { Slot } from "../../../../../packages/garment/src/derive";
import {
  mergeSources,
  usedSlots,
  type Sample,
} from "../../../../../packages/garment/src/sample";
import { download, markedPng } from "../garment/export";

export function credit(source: Source) {
  return `${source.title} · ${source.holder ?? source.id} · ${source.license ?? "许可待确认"}`;
}

const builtin = {
  main: "十二瓣团花",
  ground: "八瓣团花",
  inner: "五瓣团花",
  border: "六瓣回纹花带",
};
const derivedNames = {
  main: "主色版",
  ground: "底色版",
  border: "边饰版",
  inner: "里色版",
};

export function describe(sample: Sample) {
  const {
    style,
    params,
    open,
    color,
    repeat,
    mapping = matching,
    collection,
    refs = [],
  } = sample;
  const palette = palettes[color];
  const motif = (slot: Slot) =>
    !collection
      ? builtin[slot]
      : collection.derived
        ? derivedNames[slot]
        : collection.records[slot].name;
  const used = collection
    ? usedSlots(sample).map((slot) => collection.records[slot])
    : [];
  const subtitle = `${palette.name} · ${styles[style].name}`;
  const title = sample.name?.trim() || subtitle;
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
    `主纹 · ${motif(mapping.main)}`,
    `地纹 · ${motif(mapping.ground)}`,
    `边饰 · ${motif(mapping.border)}`,
  ];
  if (style === "mamian") slots.push(`里纹 · ${motif(mapping.inner)}`);
  // 派生配色和内置示例列出配色方案；按原有配色排布时列出所用纹谱自身的颜色。
  const colors =
    collection && !collection.derived
      ? [
          ...new Set(
            used.flatMap((r) => r.palette.map((c) => c.hex.toUpperCase())),
          ),
        ].slice(0, 5)
      : [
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
    subtitle,
    colors,
    slots,
    details: sample.material
      ? `${materials[sample.material].name} · ${details}`
      : details,
    // 设计级来源与原谱、实际使用的纹谱登记的来源合并，页面、绘字和元数据共用。
    sources: mergeSources(
      refs,
      ...(collection
        ? [collection.origin.sources, ...used.map((r) => r.sources)]
        : []),
    ),
    measure: `${dimensionsText} · 花回 ${repeat} × ${height} mm`,
  };
}

export async function savePoster(hero: HTMLCanvasElement, sample: Sample) {
  const { title, colors, slots, details, measure, sources } = describe(sample);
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
  if (sample.name) text(describe(sample).subtitle, 970, 322, 26);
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
  const note = Array.from(
    sample.description?.trim().replace(/\s+/g, " ") ?? "",
  );
  for (let i = 0; i < note.length && i < 120; i += 40)
    text(note.slice(i, i + 40).join(""), 970, 854 + (i / 40) * 27, 22);
  text("来源与制作", 970, 962, 40, ink, true);
  const collection = sample.collection;
  text(
    !collection
      ? "沿用「回纹与团花」示例的母题，调整花形、密度和配色。"
      : collection.derived
        ? `沿用「${collection.origin.name}」的结构与母题，${collection.raster ? "位图保留原色" : "派生配色"}。`
        : `按「${collection.origin.name}」等纹谱的原有配色排布。`,
    970,
    1017,
    29,
  );
  text("AI 辅助编写配方、代码与说明，浏览器按参数排布。", 970, 1073, 29);
  // 每条来源一行，过长时由 fillText 横向压缩，许可标识不截断。
  const lines = sources.length
    ? sources.length > 2
      ? [
          `来源 · ${credit(sources[0])}`,
          `另有 ${sources.length - 1} 条来源，完整署名见文件元数据`,
        ]
      : sources.map((source) => `来源 · ${credit(source)}`)
    : [
        collection
          ? "所用纹谱未登记来源与许可。"
          : "未引用馆藏图像，未经实物打样。",
      ];
  lines.forEach((line, i) => {
    text(line, 970, 1129 + i * 42, 27);
  });
  text("WenAIssance", 78, 1295, 33, ink, true);
  text("AI 辅助设计", 1644, 1296, 34, accent, true);
  const attribution = sources.length
    ? `\n来源：${sources.map(credit).join("；")}`
    : "";
  download(
    await markedPng(
      canvas,
      `${title} · ${measure} · AI 辅助设计${sample.description ? `\n设计说明：${sample.description}` : ""}${attribution}`,
    ),
    "design-card.png",
  );
}
