import diamond from "../../../../../contracts/fixtures/wenpu/diamond.png?inline";
import { coordinate } from "../../../../../packages/garment/src/collection";
import type { PatternEngine } from "../../../../../packages/garment/src/derive";
import type { Attachments } from "../../../../../packages/garment/src/images";
import { palettes } from "../../../../../packages/garment/src/palettes";

// 引擎按需加载，不进首屏包。satisfies 让 tsc 检查 PatternEngine 与引擎实现一致。
let loading: Promise<PatternEngine> | undefined;
let ready: PatternEngine | undefined;
export function loadEngine() {
  loading ??= (
    import(
      "../../../../../packages/wenpu/src/index"
    ) satisfies Promise<PatternEngine>
  ).then(
    (engine) => (ready = engine),
    (error) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
// collection 只由 makeCollection 产生，它先等引擎加载完，所以有 collection 时可同步取用。
export function loadedEngine() {
  if (!ready) throw Error("纹谱引擎尚未加载");
  return ready;
}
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
  preserve = false,
) {
  return coordinate(
    await loadEngine(),
    input,
    palettes[color],
    files,
    preserve,
  );
}
