import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { compile } from "json-schema-to-typescript";

const root = import.meta.dirname;
const dir = join(root, "generated");
const check = process.argv.includes("--check");
const outputs = new Map<string, string>();
const exportsList: string[] = [];
for (const file of readdirSync(root)
  .filter((file) => file.endsWith(".schema.json"))
  .sort()) {
  const path = join(root, file);
  const name = file.replace(".schema.json", "");
  const schema = JSON.parse(readFileSync(path, "utf8"));
  const title = name
    .split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
  const source = await compile({ ...schema, title }, title, {
    cwd: root,
    bannerComment: "// 自动生成，请运行 pnpm contracts:generate 更新。",
    maxItems: 4,
  });
  outputs.set(`${name}.ts`, source);
  exportsList.push(`export type { ${title} } from "./${name}";`);
}
outputs.set("index.ts", `${exportsList.join("\n")}\n`);
if (!check) mkdirSync(dir, { recursive: true });
const files = new Set([
  ...outputs.keys(),
  ...(existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".ts")) : []),
]);
for (const file of files) {
  const path = join(dir, file);
  const code = outputs.get(file);
  if (existsSync(path) && readFileSync(path, "utf8") === code) continue;
  if (check) {
    console.error(`${file} 与契约不同步，请运行 pnpm contracts:generate`);
    process.exitCode = 1;
  } else if (code === undefined) unlinkSync(path);
  else writeFileSync(path, code);
}
