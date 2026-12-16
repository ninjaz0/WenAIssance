import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const skillRoot = import.meta.dirname;
const repoRoot = dirname(skillRoot);
const wenpuScript = join(skillRoot, "wenpu", "scripts", "wenpu.mjs");
const analyzeScript = join(skillRoot, "wenpu", "scripts", "analyze.mjs");
const skillMdPath = join(skillRoot, "wenpu", "SKILL.md");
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
const exampleDiamondPng = join(
  repoRoot,
  "contracts",
  "fixtures",
  "wenpu",
  "diamond.png",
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
    expect(body).toContain("AI 生成");
  });

  it("调用 wenpu.mjs check 检查内置示例纹谱通过并返回退出码 0", () => {
    const result = runNodeScript(wenpuScript, ["check", exampleGenerators]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("检查通过");
  });

  it("调用 wenpu.mjs render 将示例纹谱导出为 SVG 到临时目录", async () => {
    const dir = await makeTempDir();
    const outSvg = join(dir, "rendered.svg");
    const result = runNodeScript(wenpuScript, [
      "render",
      exampleMultiLayer,
      "--out",
      outSvg,
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(outSvg);

    const info = await stat(outSvg);
    expect(info.isFile()).toBe(true);
    expect(info.size).toBeGreaterThan(0);

    const svgText = await readFile(outSvg, "utf8");
    expect(svgText.trimStart().startsWith("<svg")).toBe(true);
    expect(svgText.trimEnd().endsWith("</svg>")).toBe(true);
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

  it("analyze.mjs 使用内置 fetch/FormData 请求解纹接口并以中文处理 401/429/502/503 错误", async () => {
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
        res.end(
          JSON.stringify({
            id: "an_test00000001",
            composition: "wallpaper",
            warnings: [],
          }),
        );
      });
    });

    try {
      const dir = await makeTempDir();
      const outJson = join(dir, "analysis.json");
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
      expect(parsed.id).toBe("an_test00000001");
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
});
