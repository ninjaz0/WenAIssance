import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { root, contracts, vision, hasVision } from "./paths.mjs";

const results = new Map();
function run(name, command, args, cwd = root) {
  console.log("\n▶", name);
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) console.error(result.error);
  results.set(name, result.status === 0);
}
const bin = (...parts) => join(root, "node_modules", ...parts);
if (!process.argv.includes("--tests-only")) {
  const biome = bin("@biomejs", "biome", "bin", "biome");
  run("前端格式", process.execPath, [biome, "format", "."]);
  run("前端 lint", process.execPath, [
    biome,
    "lint",
    "--error-on-warnings",
    ".",
  ]);
  run("Python 格式", "uvx", ["ruff==0.14.10", "format", "--check", "."]);
  run("Python lint", "uvx", ["ruff==0.14.10", "check", "."]);
  run("契约类型同步", process.execPath, [
    join(contracts, "generate.ts"),
    "--check",
  ]);
  run("类型检查", process.execPath, [
    bin("typescript", "bin", "tsc"),
    "--noEmit",
  ]);
}
const vitest = bin("vitest", "vitest.mjs");
run("TS 测试", process.execPath, [vitest, "run", "--exclude", "contracts/**"]);
run("TS 契约", process.execPath, [vitest, "run", "contracts/"]);
run("Python 契约", "uv", ["run", "pytest"], contracts);
if (hasVision) run("Python 视觉服务", "uv", ["run", "pytest"], vision);
console.log("\n检查汇总");
for (const [name, ok] of results) {
  console.log(ok ? "通过" : "失败", name);
  if (!ok) process.exitCode = 1;
}
