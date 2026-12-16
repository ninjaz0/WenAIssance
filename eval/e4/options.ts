import { parseArgs } from "node:util";
import type { Instruction } from "./cases.ts";

export function parseOptions(args: string[], tasks: Instruction[]) {
  const {
    values: { llm, only, limit, out, resume },
  } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: {
      llm: { type: "string", default: "mock" },
      only: { type: "string" },
      limit: { type: "string" },
      out: { type: "string" },
      resume: { type: "boolean", default: false },
    },
  });
  if (llm !== "mock" && llm !== "http") {
    throw new Error(
      "用法 pnpm eval:e4 --llm mock|http [--only id,id] [--limit N] [--out 名字] [--resume]",
    );
  }
  if (out !== undefined && !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(out)) {
    throw new Error("--out 请用字母或数字开头的文件名，可含连字符和下划线");
  }
  let selected = tasks;
  if (only !== undefined) {
    const ids = only.split(",").map((id) => id.trim());
    if (ids.includes("") || new Set(ids).size !== ids.length) {
      throw new Error("--only 的编号不能为空或重复");
    }
    const byId = new Map(tasks.map((task) => [task.id, task]));
    selected = ids.map((id) => {
      const task = byId.get(id);
      if (!task) throw new Error(`--only 包含未知指令编号 ${id}`);
      return task;
    });
  }
  if (limit !== undefined) {
    if (!/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit))) {
      throw new Error("--limit 必须为正整数");
    }
    selected = selected.slice(0, Number(limit));
  }
  const trial = only !== undefined || limit !== undefined;
  return {
    llm,
    tasks: selected,
    trial,
    stem: out ?? (trial ? `${llm}-trial` : llm),
    resume,
  } as const;
}
