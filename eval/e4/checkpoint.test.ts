import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LlmHttpError } from "@wenaissance/agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadInstructions } from "./cases.ts";
import { runGroups } from "./checkpoint.ts";
import { evaluateGroup } from "./evaluate.ts";
import { mockLlm } from "./mock.ts";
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
  rmSync(dir, { recursive: true, force: true });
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
