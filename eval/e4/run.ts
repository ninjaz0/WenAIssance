import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createHttpLlm } from "@wenaissance/agent";
import { loadInstructions } from "./cases.ts";
import { evaluate, type Row } from "./evaluate.ts";
import { mockLlm } from "./mock.ts";
import { report } from "./report.ts";

const root = join(import.meta.dirname, "..", "..");

function httpLlm() {
  const env = join(root, ".env");
  if (existsSync(env)) process.loadEnvFile(env);
  return createHttpLlm({
    baseUrl: process.env.VITE_API_BASE || "http://127.0.0.1:8000",
    accessCode: process.env.ACCESS_CODE,
  });
}

async function main() {
  const {
    values: { llm },
  } = parseArgs({
    args: process.argv.slice(process.argv[2] === "--" ? 3 : 2),
    options: { llm: { type: "string", default: "mock" } },
  });
  if (llm !== "mock" && llm !== "http") {
    throw new Error("用法 pnpm eval:e4 --llm mock|http");
  }
  const http = llm === "http" ? httpLlm() : undefined;
  const rows: Row[] = [];
  for (const task of loadInstructions()) {
    rows.push(await evaluate(task, http ?? mockLlm(task.id)));
  }
  const result = report(rows, llm);
  const dir = join(root, "var", "e4");
  await mkdir(dir, { recursive: true });
  const md = join(dir, `${llm}.md`);
  const csv = join(dir, `${llm}.csv`);
  await writeFile(md, result.markdown, "utf8");
  await writeFile(csv, result.csv, "utf8");
  console.log(`${result.summary}\n\n${md}\n${csv}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
