import { styles, type Style } from "../../../../../packages/garment/src/styles";
const label = "AI 辅助设计";

// PNG iTXt：关键字、压缩标记、压缩方式、语言、翻译关键字、UTF-8 正文。
function internationalText(text: string) {
  const bytes = new TextEncoder().encode(`iTXtDescription\0\0\0\0\0${text}`);
  const chunk = new Uint8Array(bytes.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, bytes.length - 4);
  chunk.set(bytes, 4);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(bytes.length + 4, crc ^ 0xffffffff);
  return chunk;
}
export async function exportSheet(
  cloth: HTMLCanvasElement,
  repeat: number,
  style: Style,
  format: "png" | "svg",
  content: string,
  repeatHeight = repeat,
) {
  const w = cloth.width,
    h = cloth.height;
  const note = `${styles[style].name} · 示意图　${w / 2} × ${h / 2} mm　花回 ${repeat} × ${Number(repeatHeight.toFixed(2))} mm`;
  const info = `${note} · ${label}`;
  let blob: Blob;
  if (format === "png") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h + 96;
    const c = canvas.getContext("2d");
    if (!c) throw Error("无法绘制导出图");
    c.drawImage(cloth, 0, 0);
    c.fillStyle = "#f7f5ed";
    c.fillRect(0, h, w, 96);
    c.fillStyle = "#233d39";
    c.font = "34px sans-serif";
    c.fillText(note, 32, h + 60);
    c.fillStyle = "#a33824";
    c.textAlign = "right";
    c.fillText(label, w - 32, h + 60);
    blob = await markedPng(canvas, info);
  } else {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w / 2}mm" height="${h / 2 + 48}mm" viewBox="0 0 ${w} ${h + 96}">
 <metadata>${info}</metadata>
 <g transform="scale(2)">${content}</g>
 <rect y="${h}" width="${w}" height="96" fill="#f7f5ed"/>
 <g font-size="34" font-family="sans-serif">
 <text x="32" y="${h + 60}" fill="#233d39">${note}</text>
 <text x="${w - 32}" y="${h + 60}" text-anchor="end" fill="#a33824">${label}</text></g></svg>`;
    blob = new Blob([svg], { type: "image/svg+xml" });
  }
  download(blob, `${style}-demo.${format}`);
}

export async function markedPng(canvas: HTMLCanvasElement, info: string) {
  const raw = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!raw) throw Error("无法生成 PNG");
  // 浏览器生成的 PNG 以 12 字节的 IEND 结束。
  return new Blob(
    [raw.slice(0, -12), internationalText(info), raw.slice(-12)],
    { type: "image/png" },
  );
}

export function download(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
