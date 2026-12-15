import { readdirSync, readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createValidator } from "../../contracts/index.ts";

const dir = import.meta.dirname;
const root = resolve(dir, "../..");
const { parse } = createRequire(join(root, "contracts/package.json"))("yaml");
const name = "kb-entry.schema.json";
const official = join(root, "contracts", name);
const file = existsSync(official)
  ? official
  : join(root, "docs/contract-drafts", name);
const validate = createValidator().compile(
  JSON.parse(readFileSync(file, "utf8")),
);
const ids = new Set();
const names = new Set();
let verified = 0;
for (const path of readdirSync(dir)
  .filter((f) => f.endsWith(".yaml"))
  .sort()) {
  const entry = parse(readFileSync(join(dir, path), "utf8"));
  if (!validate(entry)) throw Error(path + JSON.stringify(validate.errors));
  if (ids.has(entry.id) || names.has(entry.name))
    throw Error(`重复条目 ${path}`);
  ids.add(entry.id);
  names.add(entry.name);
  if (entry.verified.status === "verified") verified++;
  else console.log("待核验", entry.name);
}
console.log(`共 ${ids.size}/24 条，已核验 ${verified} 条`);
