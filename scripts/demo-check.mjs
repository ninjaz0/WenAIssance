import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { root, vision } from "./paths.mjs";

const usage = `pnpm e2e
  分段运行页面示例测试和临时数据库检查，无需启动服务，不代表五步连续联排。
pnpm e2e --browser [http://127.0.0.1:5173]
  另跑着纹、成册浏览器测试，向本机预览库写入四份示例。
  请先启动前端和接口，准备 Playwright 与 Edge，可用 E2E_BROWSER 指定通道。
pnpm ping:llm
  用服务端配置分别请求 vision、text，实际请求计入用量及每日额度。`;

function localOrigin(address = "http://127.0.0.1:5173") {
  const url = URL.parse(address);
  if (
    url &&
    ["http:", "https:"].includes(url.protocol) &&
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
    !url.username &&
    !url.password &&
    url.href === `${url.origin}/`
  )
    return url.origin;
}

export function runCheck([name, ...args], spawn = spawnSync) {
  if (args[0] === "--") args.shift();
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
    return 0;
  }
  function run(command, argv, cwd = root) {
    const result = spawn(command, argv, {
      cwd,
      stdio: "inherit",
      env: { ...process.env, PYTHONUTF8: "1" },
    });
    if (result.error) console.error(`无法运行 ${command}，请检查安装及路径。`);
    return result.status ?? 1;
  }

  // app.ping 自身不解析参数，不能把 --help 或拼错的选项变成计费请求。
  if (name === "ping:llm" && !args.length) {
    console.log("即将请求 vision 和 text，实际请求计入用量及每日额度。");
    return run("uv", ["run", "python", "-m", "app.ping"], vision);
  }
  const origin = args[0] === "--browser" && localOrigin(args[1]);
  if (name !== "e2e" || args.length > 2 || (args.length && !origin)) {
    console.error(usage);
    return 2;
  }

  console.log("分段检查识纹、解纹、创纹、着纹和设计卡示例。");
  const web = run(process.execPath, [
    join(root, "node_modules", "vitest", "vitest.mjs"),
    "run",
    "apps/web/src/features/analyze/",
    "apps/web/src/app/access-code.test.tsx",
    "apps/web/src/app/design-store.test.tsx",
    "apps/web/src/features/workbench/workbench.test.tsx",
    "apps/web/src/features/garment/",
    "packages/garment/src/sample.test.ts",
    "apps/web/src/features/card/",
  ]);
  if (web) return web;
  const api = run("uv", [
    "run",
    "--project",
    vision,
    "python",
    join(root, "scripts", "e2e-preview.py"),
  ]);
  if (api || !origin) return api;
  console.log("着纹和成册浏览器测试将向本机预览库写入四份示例。");
  return run(process.execPath, [
    join(root, "scripts", "e2e-garment.mjs"),
    origin,
  ]);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = runCheck(process.argv.slice(2));
