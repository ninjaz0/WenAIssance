import { check } from "@wenaissance/wenpu";
import { expect, it } from "vitest";
import { categories, loadFixture, loadInstructions } from "./cases.ts";
import { mismatches } from "./evaluate.ts";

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
