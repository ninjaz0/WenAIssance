import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { inlineImages } from "./render/images.ts";

type Loader = (url: string) => Promise<Blob>;
type Image = ReturnType<InstanceType<typeof Resvg>["render"]>;
let ready: Promise<void> | undefined;

async function render<T>(
  svg: string,
  dpi: number,
  load: Loader | undefined,
  read: (image: Image) => T,
): Promise<T> {
  if (!Number.isFinite(dpi) || dpi <= 0) throw new Error("分辨率应为正数");
  ready ??= initWasm(
    readFile(
      createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm"),
    ),
  );
  await ready;
  const renderer = new Resvg(await inlineImages(svg, load), { dpi });
  try {
    const image = renderer.render();
    try {
      return read(image);
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}

export function renderPixels(svg: string, dpi = 300, load?: Loader) {
  return render(svg, dpi, load, (image) => ({
    width: image.width,
    height: image.height,
    pixels: image.pixels,
  }));
}
export function rasterizePng(svg: string, dpi = 300, load?: Loader) {
  return render(svg, dpi, load, (image) => image.asPng());
}
