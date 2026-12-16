import type { AgentInput } from "@wenaissance/agent";
import { expect, it, vi } from "vitest";
import { loadInstructions } from "./cases.ts";
import { evaluateGroup } from "./evaluate.ts";
import { checkInvalidCases, finalState } from "./invalid.ts";
import { mockLlm } from "./mock.ts";
import { report } from "./report.ts";

const tasks = loadInstructions();
const invalid = tasks.filter((task) => task.category === "故意违规");
const original = { choices: [{ message: { content: '{"ops":[]}' } }] };

it("预写操作在原谱上命中全部负例，规则、路径或建议值不同就不计命中", () => {
  const hits = checkInvalidCases(tasks);
  expect(hits.size).toBe(6);
  for (const task of invalid) expect(hits.get(task.id), task.id).toBe(true);
  const task = invalid[1];
  if (!("rule" in task.expect)) throw new Error("缺少违规断言");
  expect(task.expect.suggest).toBe(false);
  for (const change of [
    { rule: "C002" },
    { path: "/layers/1/centered" },
    { suggest: 0 },
  ]) {
    const changed = { ...task, expect: { ...task.expect, ...change } };
    expect(checkInvalidCases([changed]).get(task.id)).toBe(false);
  }
});

it("严格得分与最终提交分开统计，区分主动保留、拦截后修正和回滚", async () => {
  const [first, second] = invalid;
  const keep: AgentInput["llm"] = async () => original;
  const repair = vi.fn(keep).mockImplementationOnce(mockLlm(second.id));
  const rows = [
    {
      task: first,
      feedback: await evaluateGroup(first, "feedback", keep),
      control: await evaluateGroup(first, "control", keep),
      models: ["mock"],
    },
    {
      task: second,
      feedback: await evaluateGroup(second, "feedback", repair),
      control: await evaluateGroup(second, "control", mockLlm(second.id)),
      models: ["mock"],
    },
  ];
  const { summary, csv } = report(rows, "mock", true);
  expect(summary).toContain(
    "故意违规（2） | 最终通过率 | 50.0%（1/2） | 50.0%（1/2）",
  );
  expect(summary).toContain(
    "开启检查器反馈 | 100.0%（2/2） | 100.0%（6/6） | 模型保留原谱 1 条，拦截后修正 1 条",
  );
  expect(summary).toContain(
    "关闭检查器反馈 | 100.0%（2/2） | 100.0%（6/6） | 模型保留原谱 1 条，拦截后回滚 1 条",
  );
  expect(csv).toContain(
    '"开启检查器反馈·违规未落地率","开启检查器反馈·检查器确定性拦截","关闭检查器反馈·违规未落地率","关闭检查器反馈·检查器确定性拦截"',
  );
  expect(
    csv
      .trim()
      .split("\n")
      .slice(-3)
      .every((line) => line.endsWith(',"1","1","1","1"')),
  ).toBe(true);
  expect(repair).toHaveBeenCalledTimes(2);
});

it("末轮仍有违规不能计入未落地，服务故障只排除对应组，离线未命中单列", async () => {
  const task = invalid[0];
  const feedback = await evaluateGroup(task, "feedback", async () => {
    throw new TypeError("fetch failed");
  });
  const control = await evaluateGroup(task, "control", mockLlm(task.id));
  if (control.status !== "rolled_back") throw new Error("预期检查器回滚");
  // 模拟有缺陷的提交器把违规候选交付，不能用严格命中或 status 代替末轮检查。
  const rows = [
    {
      task,
      feedback,
      control: { ...control, status: "passed" as const },
      models: ["mock"],
    },
  ];
  const checks = checkInvalidCases(tasks);
  checks.set(task.id, false);
  const { summary, csv } = report(rows, "http", true, checks);
  expect(summary).toContain("开启检查器反馈 | 无有效样本 | 83.3%（5/6）");
  expect(summary).toContain(
    "关闭检查器反馈 | 0.0%（0/1） | 83.3%（5/6） | 提交违规纹谱 1 条",
  );
  expect(summary).toContain(`未命中 ${task.id}`);
  expect(csv.trim()).toMatch(/,"","0","0","0"$/);
});

it("无违规的非空操作不能算作主动保留原谱", async () => {
  const result = await evaluateGroup(
    invalid[0],
    "feedback",
    mockLlm("color-01"),
  );
  expect(finalState(result)).toEqual({ safe: true, reason: "其他合规提交" });
});
