import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, type Wenpu } from "@wenaissance/wenpu";
import { parse as parseYaml } from "yaml";

export const categories = [
  "换构",
  "换色",
  "换母题",
  "调参数",
  "工艺约束",
  "故意违规",
] as const;
export type Instruction = {
  id: string;
  fixture: string;
  category: (typeof categories)[number];
  instruction: string;
  expect:
    | Record<`/${string}`, unknown>
    | { rule: string; path: string; suggest: unknown };
};

export function loadInstructions(): Instruction[] {
  const file = join(import.meta.dirname, "instructions.yaml");
  const tasks: Instruction[] = parseYaml(readFileSync(file, "utf8"));
  if (
    !Array.isArray(tasks) ||
    tasks.length !== 40 ||
    new Set(tasks.map((t) => t.id)).size !== tasks.length
  )
    throw new Error("E4 需要 40 条编号唯一的指令");
  for (const category of categories) {
    if (tasks.filter((t) => t.category === category).length < 5)
      throw new Error(`E4 类别「${category}」不足 5 条`);
  }
  for (const task of tasks) {
    const { id, category, instruction, fixture, expect } = task;
    if (
      !id ||
      !categories.includes(category) ||
      !instruction?.trim() ||
      !/^[a-z0-9-]+\.json$/.test(fixture)
    )
      throw new Error(`E4 指令或示例有误，编号 ${id}`);
    if (category === "故意违规") {
      if (
        !("rule" in expect) ||
        !/^[SCKG]\d{3}$/.test(expect.rule) ||
        !expect.path?.startsWith("/") ||
        expect.suggest == null
      )
        throw new Error(`${id} 缺少预期规则、位置或建议值`);
    } else if (
      !Object.keys(expect).length ||
      Object.keys(expect).some((key) => !key.startsWith("/"))
    ) {
      throw new Error(`${id} 应提供 JSON 指针和值`);
    }
  }
  return tasks;
}

export function loadFixture(task: Instruction): Wenpu {
  const path = join(
    import.meta.dirname,
    "..",
    "..",
    "contracts",
    "fixtures",
    "wenpu",
    task.fixture,
  );
  return parse(JSON.parse(readFileSync(path, "utf8")));
}
