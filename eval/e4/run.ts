import { appendFileSync, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHttpLlm } from "@wenaissance/agent";
import { loadInstructions } from "./cases.ts";
import { evaluate, type Row } from "./evaluate.ts";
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
  const { llm, tasks, trial, stem } = parseOptions(
    process.argv.slice(2),
    loadInstructions(),
  );
  const http = llm === "http" ? httpLlm() : undefined;
  const dir = join(root, "var", "e4");
  await mkdir(dir, { recursive: true });
  const trace = join(dir, `${stem}.jsonl`);
  if (trial) await writeFile(trace, "", { mode: 0o600 });
  const rows: Row[] = [];
  for (const task of tasks) {
    rows.push(
      await evaluate(
        task,
        http ?? mockLlm(task.id),
        trial
          ? (entry) => appendFileSync(trace, `${JSON.stringify(entry)}\n`)
          : undefined,
      ),
    );
  }
  const result = report(rows, llm, trial);
  const md = join(dir, `${stem}.md`);
  const csv = join(dir, `${stem}.csv`);
  await writeFile(md, result.markdown, "utf8");
  await writeFile(csv, result.csv, "utf8");
  console.log(`${result.summary}\n\n${md}\n${csv}`);
  if (trial) console.log(trace);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
