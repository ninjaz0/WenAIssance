import { spawn, spawnSync } from "node:child_process";
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

const skillRoot = import.meta.dirname;
const repoRoot = dirname(skillRoot);
const wenpuScript = join(skillRoot, "wenpu", "scripts", "wenpu.mjs");
const analyzeScript = join(skillRoot, "wenpu", "scripts", "analyze.mjs");
const e2eMetadataScript = join(repoRoot, "scripts", "e2e-metadata.mjs");
const skillMdPath = join(skillRoot, "wenpu", "SKILL.md");
const rulesMdPath = join(skillRoot, "wenpu", "references", "rules.md");
const exampleGenerators = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "generators.json",
);
const exampleMultiLayer = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "multi-layer.json",
);
const exampleDerived = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "derived.json",
);
const exampleMinimalRaster = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "minimal-raster.json",
);
const exampleDiamondPng = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "diamond.png",
);
const exampleAnalysisJson = join(
  repoRoot,
  "contracts",
  "fixtures",
  "analysis",
  "met-69767.json",
);

const tempDirs = [];

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "wenpu-skill-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

function parseFrontmatter(markdown) {
  if (!markdown.startsWith("---\n")) {
    throw new Error("SKILL.md 缺少起始 YAML frontmatter 分隔线");
  }
  const endIndex = markdown.indexOf("\n---\n", 4);
  if (endIndex === -1) {
    throw new Error("SKILL.md 缺少结束 YAML frontmatter 分隔线");
  }
  const block = markdown.slice(4, endIndex);
  const body = markdown.slice(endIndex + 5);
  const fields = {};
  for (const rawLine of block.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return { fields, body };
}

function parsePngChunks(buffer) {
  expect(buffer.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  const chunks = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const actualCrc = buffer.readUInt32BE(dataEnd);
    const expectedCrc = crc32(buffer.subarray(offset + 4, dataEnd)) >>> 0;
    expect(actualCrc).toBe(expectedCrc);
    chunks.push({
      type,
      data: buffer.subarray(dataStart, dataEnd),
    });
    offset = dataEnd + 4;
    if (type === "IEND") break;
  }
  expect(chunks.at(-1)?.type).toBe("IEND");
  return chunks;
}

function runNodeScript(scriptPath, args, options = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd ?? repoRoot,
    env: { ...process.env, ...options.env },
    encoding: "utf8",
  });
}

function runNodeScriptAsync(scriptPath, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: options.cwd ?? repoRoot,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => {
      resolvePromise({ status, stdout, stderr });
    });
  });
}

function withMockServer(handler) {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer(handler);
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        rejectPromise(new Error("无法获取本地测试端口"));
        return;
      }
      resolvePromise({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe("WorkBuddy wenpu Skill", () => {
  it("校验 SKILL.md frontmatter 字段与安全说明", async () => {
    const content = await readFile(skillMdPath, "utf8");
    const { fields, body } = parseFrontmatter(content);

    expect(fields.name).toBe("wenpu");
    expect(fields.name).toMatch(/^[a-z0-9-]+$(?!\n)/);
    expect(typeof fields.description).toBe("string");
    expect(fields.description.length).toBeGreaterThan(0);
    expect(fields.description.length).toBeLessThanOrEqual(1024);
    expect(fields.description).toContain("检查纹谱");
    expect(fields.description).toContain("渲染纹谱");
    expect(fields.description).toContain("解纹");

    expect(body).toContain("pnpm setup");
    expect(body).toContain("WENPU_API_BASE");
    expect(body).toContain("X-Access-Code");
    expect(body).toContain('redirect: "error"');
    expect(body).toContain("validateAnalysis");
    expect(body).toContain("AI 生成");
    expect(body).toContain("--tile-out");
  });

  it("调用 wenpu.mjs check 核对内置示例纹谱诊断与 rules.md 说明一致", async () => {
    const genRes = runNodeScript(wenpuScript, ["check", exampleGenerators]);
    expect(genRes.status).toBe(0);
    expect(genRes.stdout).toContain("检查通过");

    const derivedJsonRes = runNodeScript(wenpuScript, [
      "check",
      exampleDerived,
      "--json",
    ]);
    expect(derivedJsonRes.status).toBe(0);
    expect(JSON.parse(derivedJsonRes.stdout)).toEqual([]);

    const rasterJsonRes = runNodeScript(wenpuScript, [
      "check",
      exampleMinimalRaster,
      "--json",
    ]);
    expect(rasterJsonRes.status).toBe(0);
    const rasterRules = JSON.parse(rasterJsonRes.stdout).map((d) => d.rule);
    expect(rasterRules).toContain("C004");
    expect(rasterRules).toContain("S004");

    const rulesMd = await readFile(rulesMdPath, "utf8");
    expect(rulesMd).toContain("自绘回纹");
    expect(rulesMd).not.toContain("Public Domain");
  });

  it("调用 wenpu.mjs render 在父目录尚不存在时自动创建嵌套目录，且无 provenance.ai 的纹谱保持无标识", async () => {
    const dir = await makeTempDir();
    const outSvg = join(dir, "fresh-var", "nested-svg", "rendered.svg");
    const outPng = join(dir, "fresh-var", "nested-png", "rendered.png");

    const svgResult = runNodeScript(wenpuScript, [
      "render",
      exampleMultiLayer,
      "--out",
      outSvg,
    ]);
    expect(svgResult.status).toBe(0);
    expect(svgResult.stdout).toContain(outSvg);

    const svgInfo = await stat(outSvg);
    expect(svgInfo.isFile()).toBe(true);
    const svgText = await readFile(outSvg, "utf8");
    expect(svgText.trimStart().startsWith("<svg")).toBe(true);
    expect(svgText.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svgText).not.toContain("<metadata>");
    expect(svgText).not.toContain("wenpu-ai-label");

    const pngResult = runNodeScript(wenpuScript, [
      "render",
      exampleGenerators,
      "--png",
      "--dpi",
      "96",
      "--out",
      outPng,
    ]);
    expect(pngResult.status).toBe(0);
    const pngBytes = await readFile(outPng);
    const chunkTypes = parsePngChunks(pngBytes).map((c) => c.type);
    expect(chunkTypes).not.toContain("iTXt");
    expect(chunkTypes).not.toContain("tEXt");
  });

  it("对含 provenance.ai 的 derived.json 导出 SVG 与 PNG 时写入可见「AI 生成」角标和元数据，并支持保留无缝花回", async () => {
    const dir = await makeTempDir();
    const labeledSvgPath = join(dir, "ai-export", "derived.svg");
    const tileSvgPath = join(dir, "ai-tile", "derived-tile.svg");

    const svgRes = runNodeScript(wenpuScript, [
      "render",
      exampleDerived,
      "--out",
      labeledSvgPath,
      "--tile-out",
      tileSvgPath,
    ]);
    expect(svgRes.status).toBe(0);

    const labeledSvg = await readFile(labeledSvgPath, "utf8");
    expect(labeledSvg).toContain("<metadata>");
    expect(labeledSvg).toContain("AI 生成");
    expect(labeledSvg).toContain("AI 辅助设计");
    expect(labeledSvg).toContain("example-model");
    expect(labeledSvg).toContain('id="wenpu-ai-label"');
    expect(labeledSvg).toContain('data-ai-label="AI 生成"');

    const tileSvg = await readFile(tileSvgPath, "utf8");
    expect(tileSvg).not.toContain("<metadata>");
    expect(tileSvg).not.toContain("wenpu-ai-label");

    const unlabeledSvgPath = join(dir, "ai-unlabeled", "raw.svg");
    const unlabeledRes = runNodeScript(wenpuScript, [
      "render",
      exampleDerived,
      "--unlabeled",
      "--out",
      unlabeledSvgPath,
    ]);
    expect(unlabeledRes.status).toBe(0);
    expect(await readFile(unlabeledSvgPath, "utf8")).toBe(tileSvg);

    const labeledPngPath = join(dir, "ai-export", "derived.png");
    const tilePngPath = join(dir, "ai-tile", "derived-tile.png");
    const pngRes = runNodeScript(wenpuScript, [
      "render",
      exampleDerived,
      "--png",
      "--dpi",
      "120",
      "--out",
      labeledPngPath,
      "--tile-out",
      tilePngPath,
    ]);
    expect(pngRes.status).toBe(0);

    const labeledPng = await readFile(labeledPngPath);
    const labeledChunks = parsePngChunks(labeledPng);
    const itxtTexts = labeledChunks
      .filter((c) => c.type === "iTXt")
      .map((c) => c.data.toString("utf8"));
    expect(
      itxtTexts.some(
        (t) =>
          t.startsWith("Description\0\0\0\0\0") &&
          t.includes("AI 生成") &&
          t.includes("AI 辅助设计"),
      ),
    ).toBe(true);
    expect(
      itxtTexts.some(
        (t) => t.startsWith("AIGC\0\0\0\0\0") && t.includes('"Label":"1"'),
      ),
    ).toBe(true);
    expect(labeledChunks.some((c) => c.type === "tEXt")).toBe(true);

    const tilePng = await readFile(tilePngPath);
    const tileChunks = parsePngChunks(tilePng);
    expect(tileChunks.some((c) => c.type === "iTXt")).toBe(false);
    expect(tileChunks.some((c) => c.type === "tEXt")).toBe(false);

    const labeledIdat = Buffer.concat(
      labeledChunks.filter((c) => c.type === "IDAT").map((c) => c.data),
    );
    const tileIdat = Buffer.concat(
      tileChunks.filter((c) => c.type === "IDAT").map((c) => c.data),
    );
    expect(Buffer.compare(labeledIdat, tileIdat)).not.toBe(0);

    const metaCheck = runNodeScript(e2eMetadataScript, [
      labeledSvgPath,
      labeledPngPath,
    ]);
    expect(metaCheck.status).toBe(0);
  });

  it("对故意破坏规则的纹谱返回退出码 1 并输出规则编号", async () => {
    const dir = await makeTempDir();
    const brokenPath = join(dir, "broken.json");
    const base = JSON.parse(await readFile(exampleGenerators, "utf8"));
    base.repeat = { w: 80, h: 60 };
    base.layers[0].group = "p4";
    await writeFile(brokenPath, JSON.stringify(base, null, 2), "utf8");

    const result = runNodeScript(wenpuScript, ["check", brokenPath], {
      cwd: dir,
      env: { WENPU_REPO: repoRoot },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("S001");

    const jsonResult = runNodeScript(wenpuScript, [
      "check",
      brokenPath,
      "--json",
    ]);
    expect(jsonResult.status).toBe(1);
    const diagnostics = JSON.parse(jsonResult.stdout);
    expect(Array.isArray(diagnostics)).toBe(true);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0].rule).toMatch(/^[SCK][0-9]{3}$(?!\n)/);
  });

  it("当 WENPU_REPO 指向无效目录时返回退出码 1 与中文提示", async () => {
    const dir = await makeTempDir();
    const result = runNodeScript(wenpuScript, ["check", exampleGenerators], {
      cwd: dir,
      env: { WENPU_REPO: dir },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("WENPU_REPO");
  });

  it("analyze.mjs 使用符合契约的响应成功落盘（自动创建缺失父目录），并以中文处理 401/429/502/503 错误", async () => {
    const validAnalysisRaw = await readFile(exampleAnalysisJson, "utf8");
    const validAnalysis = JSON.parse(validAnalysisRaw);
    let mode = "ok";
    let receivedHeader = "";
    let receivedContentType = "";
    let receivedPath = "";

    const mock = await withMockServer((req, res) => {
      receivedPath = req.url ?? "";
      receivedHeader = String(req.headers["x-access-code"] ?? "");
      receivedContentType = String(req.headers["content-type"] ?? "");
      req.resume();
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (mode === "401") {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error: { code: "unauthorized", message: "缺少或错误的访问码" },
            }),
          );
          return;
        }
        if (mode === "429") {
          res.statusCode = 429;
          res.end(
            JSON.stringify({
              error: {
                code: "budget_exhausted",
                message: "今天的模型调用额度已用完",
              },
            }),
          );
          return;
        }
        if (mode === "502") {
          res.statusCode = 502;
          res.end(
            JSON.stringify({
              error: { code: "llm_unreachable", message: "模型接口连不上" },
            }),
          );
          return;
        }
        if (mode === "503") {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              error: {
                code: "llm_not_configured",
                message: "服务端没有配置模型接口",
              },
            }),
          );
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify(validAnalysis));
      });
    });

    try {
      const dir = await makeTempDir();
      const outJson = join(dir, "fresh-var", "sub", "analysis.json");
      const okRes = await runNodeScriptAsync(
        analyzeScript,
        [exampleDiamondPng, "--px-per-mm", "10", "--out", outJson],
        {
          env: {
            WENPU_API_BASE: `${mock.baseUrl}/`,
            WENPU_ACCESS_CODE: "local-test-token",
          },
        },
      );
      expect(okRes.status).toBe(0);
      expect(receivedPath).toBe("/api/analyze");
      expect(receivedHeader).toBe("local-test-token");
      expect(receivedContentType).toContain("multipart/form-data");
      const parsed = JSON.parse(okRes.stdout);
      expect(parsed.id).toBe(validAnalysis.id);
      const saved = JSON.parse(await readFile(outJson, "utf8"));
      expect(saved.composition).toBe("wallpaper");

      for (const [status, expectedWord] of [
        ["401", "访问码"],
        ["429", "额度"],
        ["502", "上游"],
        ["503", "未完成配置"],
      ]) {
        mode = status;
        const errRes = await runNodeScriptAsync(
          analyzeScript,
          [exampleDiamondPng],
          {
            env: { WENPU_API_BASE: mock.baseUrl },
          },
        );
        expect(errRes.status).toBe(1);
        expect(errRes.stderr).toContain(status);
        expect(errRes.stderr).toContain(expectedWord);
      }
    } finally {
      await mock.close();
    }
  });

  it("analyze.mjs 拒绝跨源 307/308 重定向，第二个服务收到零次请求", async () => {
    let targetHits = 0;
    let redirectStatus = 307;

    const targetServer = await withMockServer((req, res) => {
      targetHits += 1;
      req.resume();
      req.on("end", () => {
        res.statusCode = 200;
        res.end("{}");
      });
    });

    const originServer = await withMockServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.statusCode = redirectStatus;
        res.setHeader("Location", `${targetServer.baseUrl}/api/analyze`);
        res.end();
      });
    });

    try {
      for (const code of [307, 308]) {
        redirectStatus = code;
        const res = await runNodeScriptAsync(
          analyzeScript,
          [exampleDiamondPng],
          {
            env: {
              WENPU_API_BASE: originServer.baseUrl,
              WENPU_ACCESS_CODE: "dummy-access-code",
            },
          },
        );
        expect(res.status).toBe(1);
        expect(res.stderr).toContain("重定向");
        expect(targetHits).toBe(0);
      }
    } finally {
      await originServer.close();
      await targetServer.close();
    }
  });

  it("analyze.mjs 用 validateAnalysis 校验 HTTP 200 响应，拒绝无效结构且绝不覆盖已有 --out 文件", async () => {
    let bodyToReturn = "[]";
    const mock = await withMockServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(bodyToReturn);
      });
    });

    try {
      const dir = await makeTempDir();
      const existingOut = join(dir, "existing.json");
      const sentinel = '{"keep":"unchanged"}\n';
      await writeFile(existingOut, sentinel, "utf8");

      const invalidBodies = [
        "[]",
        "{}",
        JSON.stringify({
          id: "an_test00000001",
          composition: "wallpaper",
          warnings: [],
        }),
        "not-valid-json",
      ];

      for (const invalid of invalidBodies) {
        bodyToReturn = invalid;
        const res = await runNodeScriptAsync(
          analyzeScript,
          [exampleDiamondPng, "--out", existingOut],
          {
            env: { WENPU_API_BASE: mock.baseUrl },
          },
        );
        expect(res.status).toBe(1);
        expect(res.stdout).toBe("");
        expect(
          res.stderr.includes("契约") || res.stderr.includes("合法 JSON"),
        ).toBe(true);
        expect(await readFile(existingOut, "utf8")).toBe(sentinel);
      }
    } finally {
      await mock.close();
    }
  });

  it("analyze.mjs 在上传前保护输入原图，拒绝相同路径、不同路径写法及硬链接的 --out 并保持原图字节不变", async () => {
    const validAnalysisRaw = await readFile(exampleAnalysisJson, "utf8");
    let serverHits = 0;
    const mock = await withMockServer((req, res) => {
      serverHits += 1;
      req.resume();
      req.on("end", () => {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(validAnalysisRaw);
      });
    });

    try {
      const dir = await makeTempDir();
      const subDir = join(dir, "nested");
      await mkdir(subDir, { recursive: true });
      const copiedPng = join(dir, "sample.png");
      await copyFile(exampleDiamondPng, copiedPng);
      const originalBytes = await readFile(copiedPng);

      const candidateOuts = [
        copiedPng,
        join(dir, "nested", "..", "sample.png"),
        join(dir, "nonexistent", "..", "sample.png"),
      ];

      if (process.platform === "win32" || process.platform === "darwin") {
        candidateOuts.push(join(dir, "SAMPLE.PNG"));
      }

      const symlinkPath = join(subDir, "alias.png");
      let symlinkCreated = false;
      try {
        await symlink(copiedPng, symlinkPath);
        symlinkCreated = true;
      } catch {
        // Windows 无管理员或未开开发者模式时可能无符号链接权限
      }
      if (symlinkCreated) {
        candidateOuts.push(symlinkPath);
      }

      // 硬链接与原图规范路径不同，但指向同一文件（Windows NTFS 同样支持）
      const hardlinkPath = join(dir, "output.json");
      await link(copiedPng, hardlinkPath);
      candidateOuts.push(hardlinkPath);

      for (const outArg of candidateOuts) {
        const res = await runNodeScriptAsync(
          analyzeScript,
          [copiedPng, "--out", outArg],
          {
            cwd: dir,
            env: {
              WENPU_REPO: repoRoot,
              WENPU_API_BASE: mock.baseUrl,
            },
          },
        );
        expect(res.status).toBe(1);
        expect(res.stderr).toContain("原图");
        expect(serverHits).toBe(0);
        const currentBytes = await readFile(copiedPng);
        expect(Buffer.compare(currentBytes, originalBytes)).toBe(0);
      }
    } finally {
      await mock.close();
    }
  });
});
