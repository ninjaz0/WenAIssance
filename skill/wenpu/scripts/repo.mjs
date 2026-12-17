import { existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const CASE_INSENSITIVE_PLATFORM =
  process.platform === "win32" || process.platform === "darwin";

export function hasWorkspaceMarker(dir) {
  return (
    existsSync(join(dir, "pnpm-workspace.yaml")) &&
    existsSync(join(dir, "packages", "wenpu", "src", "cli.ts")) &&
    existsSync(join(dir, "contracts", "index.ts"))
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

export function locateRepoRoot() {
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

export function requireRepoRoot() {
  const repoRoot = locateRepoRoot();
  if (!repoRoot) {
    throw new Error(
      "未找到 WenAIssance 仓库根目录（缺少 pnpm-workspace.yaml），请在仓库根目录执行或设置环境变量 WENPU_REPO",
    );
  }
  if (!existsSync(join(repoRoot, "node_modules"))) {
    throw new Error("尚未安装工作区依赖，请先在仓库根目录执行 pnpm setup");
  }
  return repoRoot;
}

export async function canonicalizePath(targetPath) {
  const resolved = resolve(targetPath);
  try {
    return await realpath(resolved);
  } catch {
    const tail = [];
    let current = resolved;
    while (true) {
      const parent = dirname(current);
      if (parent === current) {
        return resolve(current, ...tail.reverse());
      }
      tail.push(basename(current));
      current = parent;
      try {
        const realParent = await realpath(current);
        return join(realParent, ...tail.reverse());
      } catch {
        // 继续向上查找已存在的祖先目录
      }
    }
  }
}

export async function areSameFilePath(pathA, pathB) {
  const resolvedA = resolve(pathA);
  const resolvedB = resolve(pathB);
  // bigint 保留完整的卷标识和文件编号：Windows 上 dev 是卷序列号、ino 是 64 位文件编号，
  // 用 number 会丢失精度；硬链接的规范路径不同，只能靠这两项识别为同一文件。
  const [statA, statB] = await Promise.all([
    stat(resolvedA, { bigint: true }).catch(() => null),
    stat(resolvedB, { bigint: true }).catch(() => null),
  ]);
  if (
    statA &&
    statB &&
    statA.ino !== 0n &&
    statA.dev === statB.dev &&
    statA.ino === statB.ino
  ) {
    return true;
  }
  const [canonA, canonB] = await Promise.all([
    canonicalizePath(resolvedA),
    canonicalizePath(resolvedB),
  ]);
  if (CASE_INSENSITIVE_PLATFORM) {
    return canonA.toLowerCase() === canonB.toLowerCase();
  }
  return canonA === canonB;
}
