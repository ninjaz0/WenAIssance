const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
async function dataUri(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  let chunk = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const word = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    chunk +=
      alphabet[word >>> 18] +
      alphabet[(word >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(word >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[word & 63] : "=");
    if (chunk.length === 16384) {
      chunks.push(chunk);
      chunk = "";
    }
  }
  chunks.push(chunk);
  return (
    "data:" +
    (blob.type.split(";")[0] || "application/octet-stream") +
    ";base64," +
    chunks.join("")
  );
}
async function fetchImage(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`图片加载失败，HTTP ${response.status}`);
  return response.blob();
}
function decode(value: string) {
  const entities: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
  };
  return value.replace(
    /&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi,
    (_, key: string) => {
      const lower = key.toLowerCase();
      return (
        entities[lower] ??
        String.fromCodePoint(Number(lower.slice(1).replace(/^x/, "0x")))
      );
    },
  );
}
export async function inlineImages(
  svg: string,
  load: (url: string) => Promise<Blob> = fetchImage,
): Promise<string> {
  const cache = new Map<string, Promise<string>>();
  const parts: (string | Promise<string>)[] = [];
  let start = 0;
  for (const match of svg.matchAll(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<image(?=\s)(?:"[^"]*"|'[^']*'|[^"'>])*>/g,
  )) {
    if (!match[0].startsWith("<image")) continue;
    // 整个读取带引号的属性，避免把说明文字里的 href 当作链接。
    const attr = Array.from(
      match[0].matchAll(/\s+([^\s=]+)\s*=\s*(["'])(.*?)\2/gs),
    ).find((a) => a[1] === "href" || a[1] === "xlink:href");
    if (!attr) continue;
    const url = decode(attr[3]);
    if (!url || /^(data:|#)/i.test(url)) continue;
    let data = cache.get(url);
    if (!data) {
      data = load(url).then(dataUri);
      cache.set(url, data);
    }
    const offset =
      match.index + attr.index + attr[0].length - attr[3].length - 1;
    parts.push(svg.slice(start, offset), data);
    start = offset + attr[3].length;
  }
  parts.push(svg.slice(start));
  return (await Promise.all(parts)).join("");
}

export async function rasterize(
  svg: string,
  pxPerMm: number,
): Promise<ImageBitmap> {
  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    typeof createImageBitmap === "undefined"
  )
    throw new Error(
      "rasterize 需要浏览器画布环境，Node 请使用 @wenaissance/wenpu/node",
    );
  const source = await inlineImages(svg);
  const box = /<svg\b[^>]*\bviewBox\s*=\s*["']([^"']+)["']/
    .exec(source)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    box?.length !== 4 ||
    ![box[2], box[3], pxPerMm].every((v) => v > 0 && Number.isFinite(v))
  )
    throw new Error("请提供有效的 SVG viewBox 和正的每毫米像素数");
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(box[2] * pxPerMm));
  canvas.height = Math.max(1, Math.round(box[3] * pxPerMm));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  const url = URL.createObjectURL(
    new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await createImageBitmap(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}
