import {
  isCheckerMessage,
  runAgent,
  type ChatRequest,
} from "@wenaissance/agent";
import { expect, it, vi } from "vitest";
import { loadFixture, loadInstructions } from "./cases.ts";
import { evaluateGroup, score, type Score } from "./evaluate.ts";
import { mockLlm } from "./mock.ts";
import { metrics, report } from "./report.ts";

const tasks = loadInstructions();

function getTask(id: string) {
  const task = tasks.find((t) => t.id === id);
  if (!task) throw new Error(`缺少测试用例 ${id}`);
  return task;
}

it("同一条指令只在开启反馈时收到 S001，关闭时仍执行检查并按上限回滚", async () => {
  const task = getTask("structure-06");
  const llm = vi.fn(mockLlm(task.id));
  const feedback = await evaluateGroup(task, "feedback", llm);
  const control = await evaluateGroup(task, "control", llm);
  expect(feedback).toMatchObject({
    passed: true,
    first: false,
    repairs: 1,
    violations: 1,
    checked: 2,
  });
  expect(control).toMatchObject({
    passed: false,
    first: false,
    repairs: 3,
    violations: 4,
    checked: 4,
  });
  expect(control.detail).toMatch(/回滚.*S001/);
  expect(llm).toHaveBeenCalledTimes(6);
  expect(JSON.stringify(llm.mock.calls[1])).toContain("S001");
  expect(JSON.stringify(llm.mock.calls[1])).toContain("【检查器诊断】");
  for (const [request] of llm.mock.calls.slice(2)) {
    expect(request.messages.some((m) => m.content === task.instruction)).toBe(
      true,
    );
    expect(JSON.stringify(request)).not.toMatch(/S001|【检查器诊断】/);
  }
});

it("对照移除原谱诊断，但仍保留格式纠错，坏 JSON 不计入已检查候选", async () => {
  const task = getTask("structure-05");
  const llm = vi.fn(async (request: ChatRequest) => {
    if (!request.messages.some((m) => m.role === "assistant")) {
      return { choices: [{ message: { content: "bad" } }] };
    }
    return mockLlm(task.id)(request);
  });
  async function summary(group: "feedback" | "control") {
    const result = await evaluateGroup(task, group, llm);
    if (result.status === "infra_error") throw new Error(result.detail);
    const { passed, first, retries, repairs, violations, checked } = result;
    return { passed, first, retries, repairs, violations, checked };
  }
  const feedback = await summary("feedback");
  const control = await summary("control");
  expect(feedback).toEqual(control);
  expect(control).toEqual({
    retries: 0,
    first: false,
    passed: true,
    repairs: 1,
    violations: 0,
    checked: 1,
  });
  // 工艺字段的静态说明也提到 C004，只有检查器消息属于反馈。
  const original = llm.mock.calls[0][0].messages;
  expect(original.find(isCheckerMessage)?.content).toContain("C004");
  for (const [request] of llm.mock.calls.slice(2)) {
    expect(request.messages[0]).toEqual(original[0]);
    expect(request.messages.some(isCheckerMessage)).toBe(false);
    expect(JSON.stringify(request.messages.slice(1))).not.toContain("C004");
  }
  expect(JSON.stringify(llm.mock.calls[3])).toContain("JSON 解析失败");
});

it("mock 开反馈仍通过全部 40 条，只有三条普通指令依赖诊断修复", async () => {
  const repaired: string[] = [];
  for (const task of tasks) {
    const result = await runAgent({
      wenpu: loadFixture(task),
      instruction: task.instruction,
      llm: mockLlm(task.id),
    });
    const outcome = score(task, result);
    expect(outcome.passed, task.id).toBe(true);
    if (!outcome.first) repaired.push(task.id);
  }
  expect(repaired).toEqual(["structure-06", "structure-08", "craft-04"]);
});

it("通过检查但没有执行用户指令，不得分", async () => {
  const task = getTask("color-01");
  const feedback = await evaluateGroup(task, "feedback", async () => ({
    choices: [{ message: { content: '{"ops":[]}' } }],
  }));
  expect(feedback).toMatchObject({
    first: false,
    passed: false,
    violations: 0,
  });
  expect(feedback.detail).toContain("/palette/1/hex");
});

it("试跑分组记录用量、模型、耗时和失败原文，不记录请求或成功轮原文", async () => {
  const task = getTask("structure-06");
  const usage = { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 };
  const llm = mockLlm(task.id);
  const withUsage = async (request: ChatRequest) => ({
    ...(await llm(request)),
    usage: { ...usage, extra: "不应保存" },
  });
  const on = await evaluateGroup(task, "feedback", withUsage);
  const off = await evaluateGroup(task, "control", withUsage);
  expect(on).toMatchObject({
    id: task.id,
    group: "feedback",
    passed: true,
    status: "passed",
  });
  expect(on.rounds).toHaveLength(2);
  expect(on.rounds[0]).toMatchObject({
    round: 1,
    model: "mock",
    usage,
    errors: [expect.objectContaining({ rule: "S001" })],
    raw: expect.stringContaining("set_group"),
  });
  expect(on.rounds[0].elapsedMs).toBeGreaterThanOrEqual(0);
  expect(on.rounds[1].raw).toBeUndefined();
  expect(off).toMatchObject({
    group: "control",
    passed: false,
    status: "rolled_back",
  });
  expect(off.rounds).toHaveLength(4);
  expect(JSON.stringify([on, off])).not.toMatch(/request|不应保存/);
  const { markdown, csv } = report(
    [{ task, feedback: on, control: off, models: ["mock"] }],
    "mock",
    true,
  );
  expect(markdown).toContain("子集试跑（1 条）");
  expect(csv).toContain("子集试跑（1 条）");
  expect(markdown).toContain("开启检查器反馈 | 无有效样本 | 100.0%（6/6）");
  expect(csv.split("\n").find((row) => row.includes("故意违规（0）"))).toMatch(
    /,"","1","","1"$/,
  );
});

it("负例只认实际 error 的规则、路径和建议值，包括 false，拒绝仅在说明里提到规则", async () => {
  const task = getTask("invalid-02");
  const input = {
    wenpu: loadFixture(task),
    instruction: task.instruction,
    maxRounds: 1,
  };
  const result = await runAgent({ ...input, llm: mockLlm(task.id) });
  expect(score(task, result)).toMatchObject({ passed: true, first: true });
  for (const change of [
    { path: "/repeat/w" },
    { suggest: null },
    { rule: "C002" },
  ]) {
    const expected = {
      rule: "S001",
      path: "/layers/0/centered",
      suggest: false,
      ...change,
    };
    expect(score({ ...task, expect: expected }, result).passed).toBe(false);
  }
  const fake = await runAgent({
    ...input,
    llm: async () => ({
      choices: [{ message: { content: '{"ops":[],"note":"S001 已拦截"}' } }],
    }),
  });
  expect(score(task, fake).passed).toBe(false);
});

it("汇总按指令算成功和重试，按可检查的输出算违规", () => {
  const feedback: Score = {
    passed: true,
    first: true,
    repairs: 0,
    violations: 0,
    checked: 1,
    detail: "已满足",
  };
  const control: Score = {
    passed: false,
    first: false,
    repairs: 3,
    violations: 2,
    checked: 2,
    detail: "回滚",
  };
  expect(metrics([feedback, control])).toEqual([
    "50.0%（1/2）",
    "1.50",
    "50.0%（1/2）",
    "66.7%（2/3）",
  ]);
  expect(metrics([{ ...control, checked: 0, violations: 0 }]).at(-1)).toBe(
    "无可检查输出",
  );
});

it("两种报告都说明 mock 条件并转义诊断原文", async () => {
  const task = getTask("color-01");
  const feedback = await evaluateGroup(task, "feedback", mockLlm(task.id));
  const control = await evaluateGroup(task, "control", mockLlm(task.id));
  control.detail = '回滚，"错误" | 位置';
  const { markdown, csv } = report(
    [{ task, feedback, control, models: ["mock"] }],
    "mock",
  );
  for (const output of [markdown, csv]) {
    expect(output).toContain("mock 仅验证流水线");
    expect(output).toContain("关闭检查器反馈");
    expect(output).toContain("color-01");
    expect(output).toContain("平均修复轮数");
  }
  expect(markdown).toContain('回滚，"错误" \\| 位置');
  expect(csv).toContain('回滚，""错误"" | 位置');
  expect(csv).toContain('"1","0","1","0","已满足"');
});
