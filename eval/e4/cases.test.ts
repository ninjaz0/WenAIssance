import { runAgent } from "@wenaissance/agent";
import { check } from "@wenaissance/wenpu";
import { expect, it } from "vitest";
import { categories, loadFixture, loadInstructions } from "./cases.ts";
import { mismatches, score } from "./evaluate.ts";

const tasks = loadInstructions();

it("指令共 40 条，六类各至少 5 条，编号和中文指令唯一", () => {
  expect(tasks).toHaveLength(40);
  expect(categories).toHaveLength(6);
  for (const category of categories) {
    expect(
      tasks.filter((t) => t.category === category).length,
    ).toBeGreaterThanOrEqual(5);
  }
  expect(new Set(tasks.map((t) => t.id)).size).toBe(40);
  expect(new Set(tasks.map((t) => t.instruction)).size).toBe(40);
  for (const task of tasks) expect(task.instruction).toMatch(/\p{Script=Han}/u);
});

it("照抄系统提示的操作示例不能通过任何一题，示例图层和目标群也避开题目", async () => {
  for (const task of tasks) {
    const wenpu = loadFixture(task);
    const result = await runAgent({
      wenpu,
      instruction: task.instruction,
      maxRounds: 1,
      llm: async ({ messages }) => {
        const prompt = messages[0].content;
        // 若新增示例，需要逐条重放，不能只测第一条。
        expect(prompt.match(/"op"\s*:/g)).toHaveLength(1);
        const example = prompt.match(/操作示例 (\{.*?\})。/)?.[1];
        expect(example).toBeDefined();
        return { choices: [{ message: { content: `{"ops":[${example}]}` } }] };
      },
    });
    expect(score(task, result).passed, task.id).toBe(false);
    const [op] = result.log.rounds[0].ops;
    if (op.op !== "set_group") throw new Error("预期换群示例");
    expect(
      wenpu.layers.map((l) => l.id),
      task.id,
    ).not.toContain(op.layer);
    for (const [key, value] of Object.entries(task.expect)) {
      if (key.endsWith("/group")) expect(value, task.id).not.toBe(op.group);
    }
  }
});

it("每份起始纹谱均无 error，原谱不能直接通过正例，色值没有被 YAML 注释截断", () => {
  const fixtures = new Map(tasks.map((t) => [t.fixture, loadFixture(t)]));
  for (const wenpu of fixtures.values()) {
    expect(check(wenpu).filter((d) => d.level === "error")).toEqual([]);
  }
  for (const task of tasks) {
    if ("rule" in task.expect) {
      expect(task.category).toBe("故意违规");
      expect(task.expect.suggest).not.toBeNull();
      continue;
    }
    expect(
      mismatches(loadFixture(task), task.expect).length,
      task.id,
    ).toBeGreaterThan(0);
    for (const [path, value] of Object.entries(task.expect)) {
      if (path.endsWith("/hex")) expect(task.instruction).toContain(value);
    }
  }
});

it("照抄任一种改纹格式示例不能通过任何 E4 题", async () => {
  // 使用实际首轮请求取出示例，逐条回放。避免把任务的目标图层或参数当成示例。
  const examples = new Set<string>();
  for (const instruction of [
    "修改对称群",
    "打开带心",
    "调低不透明度",
    "更改墨色",
  ]) {
    await runAgent({
      wenpu: loadFixture(tasks[0]),
      instruction,
      maxRounds: 1,
      llm: async ({ messages }) => {
        const hint = messages.at(-1)?.content ?? "";
        const start = hint.indexOf('{"ops":');
        expect(start).toBeGreaterThan(0);
        examples.add(hint.slice(start, hint.lastIndexOf("}") + 1));
        return { choices: [{ message: { content: '{"ops":[]}' } }] };
      },
    });
  }
  expect(examples.size).toBe(4);
  for (const task of tasks) {
    const wenpu = loadFixture(task);
    for (const content of examples) {
      const { ops } = JSON.parse(content);
      if ("layer" in ops[0]) {
        expect(wenpu.layers.map((l) => l.id)).not.toContain(ops[0].layer);
      } else {
        expect(ops).toEqual([{ op: "操作名", 参数名: "参数值" }]);
      }
      const result = await runAgent({
        wenpu,
        instruction: task.instruction,
        maxRounds: 1,
        llm: async () => ({ choices: [{ message: { content } }] }),
      });
      expect(score(task, result).passed, task.id).toBe(false);
    }
  }
});
