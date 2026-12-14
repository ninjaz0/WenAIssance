import { execFileSync } from "node:child_process";
import { root, contracts, vision, hasVision } from "./paths.mjs";

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("请在仓库根目录运行 pnpm setup");
const args = ["install", "--frozen-lockfile"];
// pnpm 12 可能提供原生可执行文件，也可能提供 JS 入口。
const js = /\.[cm]?js$/i.test(pnpm);
execFileSync(js ? process.execPath : pnpm, js ? [pnpm, ...args] : args, {
  cwd: root,
  stdio: "inherit",
});
for (const cwd of hasVision ? [contracts, vision] : [contracts]) {
  execFileSync("uv", ["sync"], { cwd, stdio: "inherit" });
}
