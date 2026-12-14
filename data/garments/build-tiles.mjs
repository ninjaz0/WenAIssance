import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import input from "../../contracts/fixtures/wenpu/generators.json" with {
  type: "json",
};
import { deriveSet } from "../../packages/garment/src/derive.ts";
import { palettes } from "../../packages/garment/src/palettes.ts";

const entry = resolve(process.argv[2] ?? "packages/wenpu/src/index.ts");
const engine = await import(pathToFileURL(entry));
const source = engine.parse(input);
const all = [];
for (const palette of palettes) {
  const tiles = {};
  for (const { slot, next, diagnostics, changes } of deriveSet(
    engine,
    source,
    palette,
  )) {
    const { svg, widthMm, heightMm } = engine.renderTile(next);
    tiles[slot] = {
      record: next,
      svg: await engine.inlineImages(svg),
      widthMm,
      heightMm,
    };
    console.log(
      palette.name,
      slot,
      changes.length,
      "处差异",
      diagnostics.map((d) => d.rule),
    );
  }
  all.push(tiles);
}
await writeFile(
  new URL("./tiles.json", import.meta.url),
  `${JSON.stringify(all, null, 2)}\n`,
);
