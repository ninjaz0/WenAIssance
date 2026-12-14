// B 的引擎合入前，只读使用指定提交中的公开入口。输出属于本机 dist。
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
const root = resolve(import.meta.dirname, "..");
const web = createRequire(resolve(root, "apps/web/package.json"));
const { build } = await import(pathToFileURL(web.resolve("vite")));
const rev = "23b4607af3a497e29029bdde1ce0fd68064b934c";
const source = "packages/wenpu/src";
let entry = resolve(root, source, "index.ts");
let temp;
try {
  if (!existsSync(entry)) {
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8" });
    const paths = git("ls-tree", "-r", "--name-only", rev, "--", source)
      .trim()
      .split("\n");
    temp = await mkdtemp(resolve(tmpdir(), "wenpu-api-"));
    for (const path of paths) {
      if (!path.endsWith(".ts") || path.includes("/__tests__/")) continue;
      const target = resolve(temp, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, git("show", `${rev}:${path}`));
    }
    entry = resolve(temp, source, "index.ts");
  }
  await build({
    configFile: false,
    publicDir: false,
    resolve: {
      alias: { "@wenaissance/contracts": resolve(root, "contracts/index.ts") },
    },
    build: {
      lib: { entry, formats: ["es"], fileName: () => "wenpu.mjs" },
      minify: false,
      outDir: resolve(root, "packages/garment/dist"),
      emptyOutDir: false,
    },
  });
} finally {
  if (temp) await rm(temp, { recursive: true, force: true });
}
