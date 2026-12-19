import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runCheck } from "./demo-check.mjs";
import { root, vision } from "./paths.mjs";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// 只记录命令和工作目录，不启动模型、不记录子进程环境。
function check(args, ...results) {
  const calls = [];
  const status = runCheck(args, (command, argv, { cwd }) => {
    calls.push({ command, argv, cwd });
    return results.shift() ?? { status: 0 };
  });
  return { status, calls };
}

it("ping:llm 从视觉服务目录启动已有模块，返回它的失败状态", () => {
  expect(check(["ping:llm"], { status: 1 })).toEqual({
    status: 1,
    calls: [
      { command: "uv", argv: ["run", "python", "-m", "app.ping"], cwd: vision },
    ],
  });
});

it("帮助和无效参数不发模型请求、不写入预览库", () => {
  for (const name of ["ping:llm", "e2e"]) {
    expect(check([name, "--", "--help"])).toEqual({ status: 0, calls: [] });
    expect(check([name, "--unknown"])).toEqual({ status: 2, calls: [] });
  }
  for (const url of [
    "https://example.org",
    "file:///tmp",
    "http://user@localhost",
    "http://localhost/?code=test",
  ])
    expect(check(["e2e", "--browser", url])).toEqual({ status: 2, calls: [] });
});

it("默认只跑页面示例和临时库，显式给出 --browser 才转发本机地址", () => {
  const { status, calls } = check(["e2e"]);
  expect(status).toBe(0);
  expect(calls).toHaveLength(2);
  expect(calls[0].argv).toContain("apps/web/src/app/access-code.test.tsx");
  expect(calls[0].argv).toContain("apps/web/src/app/design-store.test.tsx");
  expect(calls[1].argv).toContain(join(root, "scripts", "e2e-preview.py"));
  for (const address of [[], ["http://localhost:8182"]]) {
    const browser = check(["e2e", "--browser", ...address]);
    expect(browser.calls[2].argv).toEqual([
      join(root, "scripts", "e2e-garment.mjs"),
      address[0] ?? "http://127.0.0.1:5173",
    ]);
  }
});

it("前一项失败或进程未启动时停止，保留非零退出码", () => {
  const args = ["e2e", "--browser"];
  const failed = check(args, { status: 0 }, { status: 17 });
  expect(failed.status).toBe(17);
  expect(failed.calls).toHaveLength(2);
  const missing = check(args, { status: null, error: new Error("ENOENT") });
  expect(missing.status).toBe(1);
  expect(missing.calls).toHaveLength(1);
});

it("离线联排只接受本机演示目录名，先检查分段测试和临时库", () => {
  for (const params of [
    [],
    ["../demo"],
    ["--help"],
    ["a", "extra"],
    ["/tmp"],
  ]) {
    expect(check(["e2e", "--offline", ...params])).toEqual({
      status: 2,
      calls: [],
    });
  }
  const flow = check(["e2e", "--offline", "exhibit"]);
  expect(flow.calls).toHaveLength(3);
  expect(flow.calls[2].argv).toEqual([
    "run",
    "--project",
    vision,
    "python",
    join(root, "scripts", "e2e-offline.py"),
    "exhibit",
    "--garment",
  ]);
});
