import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

function hasWorkspaceMarker(dir) {
  return (
    existsSync(join(dir, "pnpm-workspace.yaml")) &&
    existsSync(join(dir, "packages", "wenpu", "src", "cli.ts"))
  );
}

function walkUpForRepo(startDir) {
  let current = resolve(startDir);
  while (true) {
    if (hasWorkspaceMarker(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function locateRepoRoot() {
  const configured = process.env.WENPU_REPO?.trim();
  if (configured) {
    const resolved = resolve(configured);
    if (!hasWorkspaceMarker(resolved)) {
      throw new Error(
        `环境变量 WENPU_REPO 指向的目录不是有效的 WenAIssance 仓库根目录：${resolved}`,
      );
    }
    return resolved;
  }
  return (
    walkUpForRepo(process.cwd()) ?? walkUpForRepo(import.meta.dirname) ?? null
  );
}

function main() {
  const repoRoot = locateRepoRoot();
  if (!repoRoot) {
    console.error(
      "未找到 WenAIssance 仓库根目录（缺少 pnpm-workspace.yaml），请在仓库根目录执行或设置环境变量 WENPU_REPO",
    );
    process.exitCode = 1;
    return;
  }
  if (!existsSync(join(repoRoot, "node_modules"))) {
    console.error("尚未安装工作区依赖，请先在仓库根目录执行 pnpm setup");
    process.exitCode = 1;
    return;
  }
  const cliPath = join(repoRoot, "packages", "wenpu", "src", "cli.ts");
  const result = spawnSync(
    process.execPath,
    [cliPath, ...process.argv.slice(2)],
    {
      cwd: process.cwd(),
      stdio: "inherit",
    },
  );
  if (result.error) {
    console.error(`调用纹谱命令行失败：${result.error.message}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = result.status ?? 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
