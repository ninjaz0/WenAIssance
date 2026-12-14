import diamond from "../../../../../contracts/fixtures/wenpu/diamond.png?inline";
import type { Attachments } from "../../../../../packages/garment/src/images";
import type { PatternEngine } from "../../../../../packages/garment/src/derive";
import { coordinate } from "../../../../../packages/garment/src/collection";
import { palettes } from "../../../../../packages/garment/src/palettes";

const entries = import.meta.glob<PatternEngine>([
  "../../../../../packages/wenpu/src/index.ts",
  "../../../../../packages/garment/dist/wenpu.mjs",
]);
const load =
  entries["../../../../../packages/wenpu/src/index.ts"] ??
  entries["../../../../../packages/garment/dist/wenpu.mjs"];
export const hasEngine = Boolean(load);
export const examples = {
  方菱位图: async () => ({
    ...(await import(
      "../../../../../contracts/fixtures/wenpu/minimal-raster.json"
    )),
    attachments: { "diamond.png": diamond },
  }),
  菱花叠纹: () =>
    import("../../../../../contracts/fixtures/wenpu/multi-layer.json"),
  错行回纹与团花: () =>
    import("../../../../../contracts/fixtures/wenpu/frieze-rosette.json"),
  回纹与团花改稿: () =>
    import("../../../../../contracts/fixtures/wenpu/derived.json"),
};
export async function makeCollection(
  input: unknown,
  color: number,
  files?: Attachments,
) {
  if (!load) throw Error("纹谱引擎未安装，请先构建联调模块。");
  return coordinate(await load(), input, palettes[color], files);
}
