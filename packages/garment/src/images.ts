import type { Wenpu } from "../../../contracts/index.ts";

export type Attachments = Record<string, string>;
const prefix = "data:image/png;base64,";
const maxBytes = 768 * 1024;

export async function readFiles(files: File[]) {
  const json = files.filter((f) => /\.json$/i.test(f.name));
  const images = files.filter((f) => /\.png$/i.test(f.name));
  if (
    json.length !== 1 ||
    json[0].size > 128 * 1024 ||
    files.length !== images.length + 1
  )
    throw Error("请选择一份不超过 128 KiB 的纹谱 JSON，可同时选择引用的 PNG。");
  if (images.length > 8 || images.reduce((n, f) => n + f.size, 0) > maxBytes)
    throw Error("最多附带 8 张 PNG，合计不超过 768 KiB。");
  const attachments: Attachments = Object.create(null);
  for (const file of images) {
    if (Object.hasOwn(attachments, file.name))
      throw Error("图片文件名不能重复。");
    attachments[file.name] = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(Error("无法读取 PNG。"));
      reader.readAsDataURL(new Blob([file], { type: "image/png" }));
    });
  }
  return { input: JSON.parse(await json[0].text()), attachments };
}

// 原谱可能来自只读分享。只解析本地 PNG，任何情况下都不向纹谱指定的地址发请求。
export async function prepareImages(origin: Wenpu, files: Attachments) {
  const used: Attachments = Object.create(null);
  const blobs = new Map<string, Blob>();
  let total = 0;
  // 只读取图层实际放置的位图母题，未放置的定义不需要附图。
  const placed = new Set(
    origin.layers.flatMap((layer) =>
      layer.type === "fill" ? [] : layer.items.map((item) => item.motif),
    ),
  );
  for (const [id, motif] of Object.entries(origin.motifs)) {
    if (motif.kind !== "raster" || !placed.has(id)) continue;
    const {
      href,
      px: [width, height],
    } = motif;
    const inline = href.startsWith(prefix);
    const name = href.replace(/^\.\//, "");
    if (!inline && !/^[^/\\:?*"#<>|]+\.png$/i.test(name))
      throw Error("仅支持同目录 PNG 或内嵌 PNG，不会读取外部地址。");
    const value = inline
      ? href
      : Object.hasOwn(files, name)
        ? files[name]
        : undefined;
    if (typeof value !== "string" || !value.startsWith(prefix))
      throw Error(`请同时选择纹谱和引用的图片「${name}」。`);
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      Math.max(width, height) > 2048
    )
      throw Error("PNG 宽高须在 1 到 2048 像素之间。");
    const bytes = Uint8Array.from(atob(value.slice(prefix.length)), (c) =>
      c.charCodeAt(0),
    );
    const header = new DataView(bytes.buffer);
    if (
      bytes.length < 33 ||
      header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452 ||
      header.getUint32(16) !== width ||
      header.getUint32(20) !== height
    )
      throw Error("请核对 PNG 格式与纹谱声明的像素尺寸。");
    if (blobs.has(href)) continue;
    total += bytes.length;
    if (total > maxBytes || blobs.size >= 8)
      throw Error("最多支持 8 张 PNG，合计不超过 768 KiB。");
    const blob = new Blob([bytes], { type: "image/png" });
    const bitmap = await createImageBitmap(blob);
    bitmap.close();
    blobs.set(href, blob);
    if (!inline) used[name] = value;
  }
  return {
    raster: blobs.size > 0,
    attachments: used,
    async load(url: string) {
      const image = blobs.get(url);
      if (!image) throw Error("找不到已验证的本地图片。");
      return image;
    },
  };
}
