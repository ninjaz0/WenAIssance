import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const web = join(root, "apps", "web");
const vite = join(web, "node_modules", "vite", "bin", "vite.js");
const args = process.argv.slice(2);
const port = args.find((arg) => arg !== "--no-open") ?? "8182";
if (
  !/^\d+$/.test(port) ||
  Number(port) < 1 ||
  Number(port) > 65535 ||
  args.filter((arg) => arg !== "--no-open").length > 1
) {
  console.error("用法：node deploy/quick-start.mjs [端口] [--no-open]");
  process.exit(1);
}

function run(command, options, cwd = root) {
  const result = spawnSync(command, options, { cwd, stdio: "inherit" });
  if (result.error) {
    console.error("无法启动", command, "，请确认工具已安装并加入 PATH。");
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!existsSync(vite)) {
  console.error("缺少前端依赖，请先在项目根目录运行 pnpm setup。");
  process.exit(1);
}
run("uv", ["--version"]);
console.log("正在构建纹艺复兴…");
run(process.execPath, [vite, "build"], web);
run("uv", [
  "run",
  join("scripts", "e2e-preview.py"),
  "--serve",
  "--built",
  "--port",
  port,
  ...(args.includes("--no-open") ? [] : ["--open"]),
]);
