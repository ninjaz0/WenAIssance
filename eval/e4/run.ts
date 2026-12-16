import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHttpLlm } from "@wenaissance/agent";
import { loadInstructions } from "./cases.ts";
import { runGroups } from "./checkpoint.ts";
import { checkInvalidCases } from "./invalid.ts";
import { mockLlm } from "./mock.ts";
import { parseOptions } from "./options.ts";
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
  const tasks = loadInstructions();
  const options = parseOptions(process.argv.slice(2), tasks);
  const checks = checkInvalidCases(tasks);
  const { llm, trial, stem } = options;
  const http = llm === "http" ? httpLlm() : undefined;
  const dir = join(root, "var", "e4");
  await mkdir(dir, { recursive: true });
  const trace = join(dir, `${stem}.jsonl`);
  const rows = await runGroups(trace, options, (id) => http ?? mockLlm(id));
  const result = report(rows, llm, trial, checks);
  const md = join(dir, `${stem}.md`);
  const csv = join(dir, `${stem}.csv`);
  await writeFile(md, result.markdown, "utf8");
  await writeFile(csv, result.csv, "utf8");
  console.log(`${result.summary}\n\n${md}\n${csv}\n${trace}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
