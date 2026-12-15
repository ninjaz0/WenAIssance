import { isDeepStrictEqual } from "node:util";
import {
  isCheckerMessage,
  runAgent,
  type AgentInput,
  type AgentResult,
} from "@wenaissance/agent";
import type { Wenpu } from "@wenaissance/wenpu";
import { type Instruction, loadFixture } from "./cases.ts";

export type Score = {
  passed: boolean;
  first: boolean;
  repairs: number;
  checked: number;
  violations: number;
  detail: string;
};

export type Row = {
  task: Instruction;
  feedback: Score;
  control: Score;
  models: string[];
};

export function mismatches(
  wenpu: Wenpu,
  expected: Record<`/${string}`, unknown>,
) {
  return Object.entries(expected)
    .filter(([path, value]) => {
      let actual: unknown = wenpu;
      for (const part of path.slice(1).split("/")) {
        const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
        if (
          !actual ||
          typeof actual !== "object" ||
          !Object.hasOwn(actual, key)
        )
          return true;
        actual = (actual as Record<string, unknown>)[key];
      }
      return !isDeepStrictEqual(actual, value);
    })
    .map(([path]) => path);
}

export function score(task: Instruction, result: AgentResult): Score {
  const { log, wenpu } = result;
  const checked = log.rounds.filter((round) => !round.error);
  const counts = {
    repairs: result.rounds - 1,
    checked: checked.length,
    violations: checked.filter((round) =>
      round.diagnostics.some((d) => d.level === "error"),
    ).length,
  };
  const expected = task.expect;
  if ("rule" in expected) {
    // 拦截证据来自检查器，即使后续修复或最终回滚也保留。
    const hit = log.rounds.findIndex((round) =>
      round.diagnostics.some(
        (d) =>
          d.level === "error" &&
          d.rule === expected.rule &&
          d.path === expected.path &&
          isDeepStrictEqual(d.suggest, expected.suggest),
      ),
    );
    const outcome = log.status === "rolled_back" ? "已回滚" : "已提交";
    return {
      ...counts,
      passed: hit >= 0,
      first: hit === 0,
      detail:
        hit < 0
          ? `未命中 ${expected.rule} 的位置和建议值（${outcome}）`
          : `第 ${hit + 1} 轮拦截 ${expected.rule}，建议 ${JSON.stringify(expected.suggest)}（${outcome}）`,
    };
  }
  const missing = mismatches(wenpu, expected);
  const passed = log.status === "passed" && missing.length === 0;
  return {
    ...counts,
    passed,
    first: passed && result.passedFirstTry,
    detail:
      log.status === "rolled_back"
        ? log.reason
        : passed
          ? "已满足"
          : `未满足 ${missing.join("、")}`,
  };
}

export async function evaluate(
  task: Instruction,
  llm: AgentInput["llm"],
): Promise<Row> {
  const input = { wenpu: loadFixture(task), instruction: task.instruction };
  const feedback = await runAgent({ ...input, llm });
  const control = await runAgent({
    ...input,
    llm: (request) =>
      llm({
        ...request,
        messages: request.messages.filter((m) => !isCheckerMessage(m)),
      }),
  });
  return {
    task,
    feedback: score(task, feedback),
    control: score(task, control),
    models: [
      ...new Set(
        [...feedback.log.rounds, ...control.log.rounds].map(
          (round) => round.model,
        ),
      ),
    ],
  };
}
