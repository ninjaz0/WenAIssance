import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { validateKbEntry } from "../../contracts/index.ts";

const dir = import.meta.dirname;
const root = resolve(dir, "../..");
const { parse } = createRequire(join(root, "contracts/package.json"))("yaml");
const ids = new Set();
const names = new Set();
let verified = 0;
for (const path of readdirSync(dir)
  .filter((f) => f.endsWith(".yaml"))
  .sort()) {
  const entry = parse(readFileSync(join(dir, path), "utf8"));
  if (!validateKbEntry(entry))
    throw Error(path + JSON.stringify(validateKbEntry.errors));
  if (ids.has(entry.id) || names.has(entry.name))
    throw Error(`重复条目 ${path}`);
  ids.add(entry.id);
  names.add(entry.name);
  if (entry.verified.status === "verified") verified++;
  else console.log("待核验", entry.name);
}
console.log(`共 ${ids.size}/24 条，已核验 ${verified} 条`);
