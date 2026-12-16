import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHttpLlm, LlmHttpError } from "@wenaissance/agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadInstructions } from "./cases.ts";
import { runGroups } from "./checkpoint.ts";
import { evaluateGroup } from "./evaluate.ts";
import { mockLlm, scriptedOps } from "./mock.ts";
import { parseOptions } from "./options.ts";
import { metrics, report } from "./report.ts";

const tasks = loadInstructions()
  .filter((t) => t.category === "换色")
  .slice(0, 2);
const trial = { tasks: tasks.slice(0, 1), llm: "http", resume: true } as const;
let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "e4-"));
  path = join(dir, "trial.jsonl");
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

function success(id: string) {
  const content = JSON.stringify({ ops: scriptedOps(id) });
  return Response.json({ choices: [{ message: { content } }] });
}

function replay(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it.each([
  [401, "unauthorized", "缺少或错误的访问码"],
  [403, "forbidden", "Forbidden"],
  [429, "budget_exhausted", "今天的模型调用额度已用完"],
  [503, "llm_not_configured", "服务端没有配置模型接口"],
  [502, "llm_error", "模型接口返回 401"],
  [502, "llm_error", "模型接口返回 402"],
  [502, "llm_error", "模型接口返回 403"],
  [502, "llm_error", "模型接口返回 429"],
  [502, "llm_error", "模型接口返回 400"],
  [502, "llm_error", "未知上游状态"],
  [502, "llm_bad_response", "模型接口返回的不是 JSON 对象"],
] as const)(
  "代理返回 %i / %s（%s）立即停止评测，--resume 只补缺组",
  async (status, code, message) => {
    const fetch = replay(
      success(tasks[0].id),
      Response.json({ error: { code, message } }, { status }),
      success(tasks[0].id),
      success(tasks[1].id),
      success(tasks[1].id),
    );
    const run = (...args: string[]) =>
      runGroups(path, parseOptions(["--llm", "http", ...args], tasks), () =>
        createHttpLlm(),
      );
    await expect(run()).rejects.toMatchObject({ status, code, message });
    expect(fetch).toHaveBeenCalledTimes(2);
    const first = readFileSync(path, "utf8");
    expect(JSON.parse(first)).toMatchObject({
      id: tasks[0].id,
      group: "feedback",
      passed: true,
    });

    const rows = await run("--resume");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.feedback.passed).toBe(true);
      expect(row.control.passed).toBe(true);
    }
    expect(readFileSync(path, "utf8").startsWith(first)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(await run("--resume")).toEqual(rows);
    expect(fetch).toHaveBeenCalledTimes(5);
  },
);

it.each([
  ["llm_unreachable", "模型接口连不上", "network"],
  ["llm_timeout", "模型接口超时", "timeout"],
  ["llm_error", "模型接口返回 408", "timeout"],
  ["llm_error", "模型接口返回 503", "HTTP 503"],
])("代理转发暂时故障 %s（%s）时重试当前组", async (code, message, reason) => {
  const fetch = replay(
    Response.json({ error: { code, message } }, { status: 502 }),
    success(tasks[0].id),
    success(tasks[0].id),
  );
  const [row] = await runGroups(path, trial, () => createHttpLlm());
  expect(row.feedback).toMatchObject({
    passed: true,
    retries: 1,
    failedAttempts: [{ reason }],
  });
  expect(row.control).toMatchObject({ passed: true, retries: 0 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("每组即写，鉴权失败保留前一组，续跑只补缺组，再次续跑可离线还原报告", async () => {
  const call = vi.fn(mockLlm(tasks[0].id));
  const denied = new LlmHttpError(401, "unauthorized", "鉴权失败");
  call
    .mockImplementationOnce(mockLlm(tasks[0].id))
    .mockRejectedValueOnce(denied);
  await expect(runGroups(path, trial, () => call)).rejects.toBe(denied);
  const first = readFileSync(path, "utf8");
  expect(JSON.parse(first)).toMatchObject({ group: "feedback", passed: true });
  expect(call).toHaveBeenCalledTimes(2);
  appendFileSync(path, '{"id":"未写完');
  const rows = await runGroups(path, trial, () => call);
  expect(call).toHaveBeenCalledTimes(3);
  const text = readFileSync(path, "utf8");
  expect(text.startsWith(first)).toBe(true);
  expect(text.trim().split("\n")).toHaveLength(2);
  const restored = await runGroups(path, trial, () => call);
  expect(report(restored, "http")).toEqual(report(rows, "http"));
  expect(call).toHaveBeenCalledTimes(3);
  expect(readFileSync(path, "utf8")).toBe(text);
  await runGroups(path, { ...trial, resume: false }, () => call);
  expect(call).toHaveBeenCalledTimes(5);
  expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(2);
});

it("续跑拒绝混用模式、行内损坏、缺少得分或重复分组，不覆盖原文件", async () => {
  await runGroups(path, trial, mockLlm);
  const text = readFileSync(path, "utf8");
  const provider = vi.fn(mockLlm);
  await expect(
    runGroups(path, { ...trial, llm: "mock" }, provider),
  ).rejects.toThrow("模式");
  for (const data of ["bad\n", "{}\n", text]) {
    writeFileSync(path, data + text);
    await expect(runGroups(path, trial, provider)).rejects.toThrow("JSONL");
    expect(readFileSync(path, "utf8")).toBe(data + text);
  }
  expect(provider).not.toHaveBeenCalled();
});

it("离线续跑兼容未记录操作数的负例，保留原始严格分和 JSONL", async () => {
  const selected = loadInstructions().filter((t) => t.id === "invalid-04");
  const options = { ...trial, tasks: selected };
  await runGroups(path, options, () => async () => ({
    choices: [{ message: { content: '{"ops":[],"note":"保留原谱"}' } }],
  }));
  const legacy = readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map(
      (line) =>
        JSON.stringify(JSON.parse(line), (key, value) =>
          key === "opCount" ? undefined : value,
        ) + "\n",
    )
    .join("");
  writeFileSync(path, legacy);
  const provider = vi.fn(mockLlm);
  const rows = await runGroups(path, options, provider);
  const { summary } = report(rows, "http", true);
  expect(summary).toContain(
    "故意违规（1） | 最终通过率 | 0.0%（0/1） | 0.0%（0/1）",
  );
  expect(summary).toContain(
    "100.0%（1/1） | 100.0%（6/6） | 模型保留原谱 1 条",
  );
  expect(provider).not.toHaveBeenCalled();
  expect(readFileSync(path, "utf8")).toBe(legacy);
  const record = JSON.parse(legacy.split("\n")[0]);
  delete record.rounds[0].errors;
  writeFileSync(path, JSON.stringify(record));
  await expect(runGroups(path, options, provider)).rejects.toThrow("不完整");
  expect(provider).not.toHaveBeenCalled();
});

it("修复途中代理超时，从原谱整组重跑，保留中断请求用量，修复轮数只算完成的尝试", async () => {
  const task = tasks[0];
  const call = vi
    .fn(mockLlm(task.id))
    .mockResolvedValueOnce({
      choices: [{ message: { content: "bad" } }],
      usage: { total_tokens: 9 },
    })
    .mockRejectedValueOnce(new LlmHttpError(502, "llm_timeout", "不应记录"))
    .mockRejectedValueOnce(new TypeError("fetch failed"));
  const entry = await evaluateGroup(task, "control", call);
  expect(entry).toMatchObject({
    passed: true,
    first: true,
    repairs: 0,
    retries: 2,
    checked: 1,
    failedAttempts: [
      {
        reason: "timeout",
        rounds: [
          { round: 1, usage: { total_tokens: 9 } },
          { round: 2, usage: null },
        ],
      },
      { reason: "network", rounds: [{ round: 1 }] },
    ],
  });
  expect(JSON.stringify(entry)).not.toContain("不应记录");
  expect(
    call.mock.calls[1][0].messages.some((m) => m.role === "assistant"),
  ).toBe(true);
  expect(call.mock.calls[3][0]).toEqual(call.mock.calls[0][0]);
  expect(entry.rounds).toHaveLength(1);
});

it("5xx 连续三次只给当前组记 infra_error，继续评测，各指标按有效组统计", async () => {
  const unavailable = new LlmHttpError(503, "unavailable", "服务不可用");
  const call = vi
    .fn(mockLlm(tasks[0].id))
    .mockRejectedValueOnce(unavailable)
    .mockRejectedValueOnce(unavailable)
    .mockRejectedValueOnce(unavailable);
  const rows = await runGroups(path, { ...trial, tasks }, (id) =>
    id === tasks[0].id ? call : mockLlm(id),
  );
  expect(call).toHaveBeenCalledTimes(4);
  const record = JSON.parse(readFileSync(path, "utf8").split("\n")[0]);
  expect(record).toMatchObject({
    status: "infra_error",
    retries: 2,
    passed: null,
    rounds: [],
  });
  expect(record.failedAttempts).toHaveLength(3);
  const { markdown, csv } = report(rows, "http");
  expect(markdown).toContain("最终通过率 | 100.0%（1/1） | 100.0%（2/2）");
  expect(markdown).toContain("infra_error 数 | 1 | 0");
  expect(csv).toContain("开启检查器反馈·infra_error 数");
  expect(csv).toContain(',"1","1","0","1","0","","0"');
  expect(metrics([rows[0].feedback], "csv")).toEqual(["", "", "", ""]);
  expect(report(rows.slice(0, 1), "http").markdown).toContain("无有效样本");
  const provider = vi.fn(mockLlm);
  expect(await runGroups(path, { ...trial, tasks }, provider)).toEqual(rows);
  expect(provider).not.toHaveBeenCalled();
});
