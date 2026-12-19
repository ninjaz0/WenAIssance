// 用工作台的公共接口读取真实解纹响应。位图仍由原来的 /files/ 地址加载。
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { validateAnalysis } from "../../../contracts/index.ts";
import { check, parse, renderTile } from "../../../packages/wenpu/src/index.ts";
import { rasterizePng } from "../../../packages/wenpu/src/node-raster.ts";

const dir = process.argv[2];
const results = JSON.parse(await readFile(join(dir, "samples.json"), "utf8"));
for (const [i, result] of results.entries()) {
  assert.ok(validateAnalysis(result), JSON.stringify(validateAnalysis.errors));
  const draft = parse(result.wenpu_draft);
  assert.deepEqual(
    check(draft).filter((d) => d.level === "error"),
    [],
  );
  const { svg, widthMm } = renderTile(draft);
  const dpi = (25.4 * result.cell.width) / widthMm;
  const png = await rasterizePng(svg, dpi, async (url) => {
    assert.match(url, /^\/files\/cells\/[a-z0-9_-]+\.png$/);
    return new Blob([await readFile(join(dir, url))], { type: "image/png" });
  });
  await writeFile(join(dir, `render-${i}.png`), png);
}
