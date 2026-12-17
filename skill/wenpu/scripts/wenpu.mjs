import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, parse as parsePath, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { addPngAiChunks, addSvgAiLabel, hasAiProvenance } from "./ai-label.mjs";
import { areSameFilePath, requireRepoRoot } from "./repo.mjs";

function scanWrapperArgs(rawArgs) {
  const forwarded = [];
  const positionals = [];
  let outValue;
  let tileOutValue;
  let dpiValue;
  let regionValue;
  let isPng = false;
  let isHelp = false;
  let unlabeled = false;

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--") {
      forwarded.push(...rawArgs.slice(i));
      positionals.push(...rawArgs.slice(i + 1));
      break;
    }
    if (arg === "--unlabeled") {
      unlabeled = true;
      continue;
    }
    if (arg === "--tile-out") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("选项 --tile-out 缺少输出路径参数");
      }
      tileOutValue = rawArgs[++i];
      continue;
    }
    if (arg.startsWith("--tile-out=")) {
      tileOutValue = arg.slice("--tile-out=".length);
      if (!tileOutValue) {
        throw new Error("选项 --tile-out 缺少输出路径参数");
      }
      continue;
    }
    if (arg === "--help") isHelp = true;
    if (arg === "--png") isPng = true;

    if (arg === "--out" && i + 1 < rawArgs.length) {
      outValue = rawArgs[i + 1];
      forwarded.push(arg, rawArgs[++i]);
      continue;
    }
    if (arg.startsWith("--out=")) {
      outValue = arg.slice("--out=".length);
      forwarded.push(arg);
      continue;
    }
    if (arg === "--dpi" && i + 1 < rawArgs.length) {
      dpiValue = rawArgs[i + 1];
      forwarded.push(arg, rawArgs[++i]);
      continue;
    }
    if (arg.startsWith("--dpi=")) {
      dpiValue = arg.slice("--dpi=".length);
      forwarded.push(arg);
      continue;
    }
    if (arg === "--region" && i + 1 < rawArgs.length) {
      regionValue = rawArgs[i + 1];
      forwarded.push(arg, rawArgs[++i]);
      continue;
    }
    if (arg.startsWith("--region=")) {
      regionValue = arg.slice("--region=".length);
      forwarded.push(arg);
      continue;
    }

    if (!arg.startsWith("-")) {
      positionals.push(arg);
    }
    forwarded.push(arg);
  }

  return {
    forwarded,
    command: positionals[0],
    file: positionals[1],
    positionalsCount: positionals.length,
    outValue,
    tileOutValue,
    dpiValue,
    regionValue,
    isPng,
    isHelp,
    unlabeled,
  };
}

async function resolveOutputTarget(inputPath, outSpec, isPng) {
  const defaultName = `${parsePath(inputPath).name}.${isPng ? "png" : "svg"}`;
  if (outSpec === undefined) {
    return resolve(defaultName);
  }
  if (!outSpec.trim()) {
    throw new Error("输出路径参数不能为空");
  }
  const candidate = resolve(outSpec);
  if (outSpec.endsWith("/") || outSpec.endsWith("\\")) {
    await mkdir(candidate, { recursive: true });
    return join(candidate, defaultName);
  }
  const existing = await stat(candidate).catch(() => null);
  if (existing?.isDirectory()) {
    return join(candidate, defaultName);
  }
  await mkdir(dirname(candidate), { recursive: true });
  return candidate;
}

function runCli(cliPath, args, stdio = "inherit") {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: process.cwd(),
    stdio,
  });
  if (result.error) {
    throw new Error(`调用纹谱命令行失败：${result.error.message}`);
  }
  return result;
}

async function main() {
  const repoRoot = requireRepoRoot();
  const cliPath = join(repoRoot, "packages", "wenpu", "src", "cli.ts");
  const parsed = scanWrapperArgs(process.argv.slice(2));

  if (parsed.isHelp) {
    const result = runCli(cliPath, ["--help"]);
    if (result.status === 0) {
      console.log(
        "技能包装器附加选项（仅 render）：[--unlabeled 导出无角标无缝花回] [--tile-out 另存无缝花回路径]",
      );
    }
    process.exitCode = result.status ?? 1;
    return;
  }

  if (
    (parsed.unlabeled || parsed.tileOutValue !== undefined) &&
    parsed.command !== "render"
  ) {
    throw new Error("选项 --unlabeled 和 --tile-out 仅用于 render 子命令");
  }

  if (
    parsed.command !== "render" ||
    parsed.positionalsCount !== 2 ||
    !parsed.file
  ) {
    const result = runCli(cliPath, parsed.forwarded);
    process.exitCode = result.status ?? 1;
    return;
  }

  const inputPath = resolve(parsed.file);
  if (!existsSync(inputPath)) {
    const result = runCli(cliPath, parsed.forwarded);
    process.exitCode = result.status ?? 1;
    return;
  }

  let doc = null;
  try {
    doc = JSON.parse(await readFile(inputPath, "utf8"));
  } catch {
    const result = runCli(cliPath, parsed.forwarded);
    process.exitCode = result.status ?? 1;
    return;
  }

  const finalOutPath = await resolveOutputTarget(
    inputPath,
    parsed.outValue,
    parsed.isPng,
  );
  if (await areSameFilePath(inputPath, finalOutPath)) {
    throw new Error("输出路径不能覆盖输入纹谱");
  }

  let finalTileOutPath = null;
  if (parsed.tileOutValue !== undefined) {
    finalTileOutPath = await resolveOutputTarget(
      inputPath,
      parsed.tileOutValue,
      parsed.isPng,
    );
    if (await areSameFilePath(inputPath, finalTileOutPath)) {
      throw new Error("无缝花回输出路径 --tile-out 不能覆盖输入纹谱");
    }
    if (await areSameFilePath(finalOutPath, finalTileOutPath)) {
      throw new Error("无缝花回输出路径 --tile-out 不能与主输出路径相同");
    }
  }

  const needsAiLabel = hasAiProvenance(doc) && !parsed.unlabeled;
  if (!needsAiLabel) {
    const result = runCli(cliPath, parsed.forwarded);
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
    if (finalTileOutPath) {
      await copyFile(finalOutPath, finalTileOutPath);
      console.log(`已导出无缝花回 ${finalTileOutPath}`);
    }
    return;
  }

  if (!parsed.isPng) {
    const result = runCli(cliPath, parsed.forwarded);
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
    const rawSvg = await readFile(finalOutPath, "utf8");
    if (finalTileOutPath) {
      await writeFile(finalTileOutPath, rawSvg, "utf8");
      console.log(`已导出无缝花回 ${finalTileOutPath}`);
    }
    const labeledSvg = addSvgAiLabel(rawSvg, doc);
    await writeFile(finalOutPath, labeledSvg, "utf8");
    return;
  }

  const tempDir = await mkdtemp(join(tmpdir(), "wenpu-ai-render-"));
  try {
    const tempSvgPath = join(tempDir, "tile.svg");
    const svgCliArgs = [];
    for (let i = 0; i < parsed.forwarded.length; i++) {
      const token = parsed.forwarded[i];
      if (token === "--png") continue;
      if (token === "--out" && i + 1 < parsed.forwarded.length) {
        i++;
        continue;
      }
      if (token.startsWith("--out=")) continue;
      svgCliArgs.push(token);
    }
    svgCliArgs.push("--out", tempSvgPath);

    const svgResult = runCli(cliPath, svgCliArgs, [
      "ignore",
      "pipe",
      "inherit",
    ]);
    if (svgResult.status !== 0) {
      process.exitCode = svgResult.status ?? 1;
      return;
    }

    const rawSvg = await readFile(tempSvgPath, "utf8");
    const dpi =
      parsed.dpiValue === undefined
        ? (doc?.craft?.dpi ?? 300)
        : Number(parsed.dpiValue);
    const rasterModuleUrl = pathToFileURL(
      join(repoRoot, "packages", "wenpu", "src", "node-raster.ts"),
    ).href;
    const { rasterizePng } = await import(rasterModuleUrl);

    if (finalTileOutPath) {
      const rawPng = await rasterizePng(rawSvg, dpi);
      await writeFile(finalTileOutPath, rawPng);
      console.log(`已导出无缝花回 ${finalTileOutPath}`);
    }

    const labeledSvg = addSvgAiLabel(rawSvg, doc);
    const labeledPng = await rasterizePng(labeledSvg, dpi);
    const finalPng = addPngAiChunks(labeledPng, doc);
    await writeFile(finalOutPath, finalPng);
    console.log(`已导出 ${finalOutPath}`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
