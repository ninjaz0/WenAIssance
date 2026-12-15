import { isDeepStrictEqual } from "node:util";
import {
  isCheckerMessage,
  runAgent,
  type AgentInput,
  type AgentLog,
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

type Group = "feedback" | "control";

function trialEntry(
  id: string,
  group: Group,
  log: AgentLog,
  { passed, detail }: Score,
) {
  return {
    id,
    group,
    passed,
    detail,
    status: log.status,
    rounds: log.rounds.map(
      ({ elapsedMs, model, usage, diagnostics, error, raw }) => {
        const errors = diagnostics.filter((d) => d.level === "error");
        return {
          elapsedMs,
          model,
          usage: usage && {
            prompt_tokens: usage.prompt_tokens,
            completion_tokens: usage.completion_tokens,
            total_tokens: usage.total_tokens,
          },
          errors,
          error,
          raw: !passed || error || errors.length ? raw : undefined,
        };
      },
    ),
  };
}

export async function evaluate(
  task: Instruction,
  llm: AgentInput["llm"],
  record?: (entry: ReturnType<typeof trialEntry>) => void,
): Promise<Row> {
  const input = { wenpu: loadFixture(task), instruction: task.instruction };
  const models = new Set<string>();
  async function run(group: Group, call: AgentInput["llm"]) {
    const result = await runAgent({ ...input, llm: call });
    for (const round of result.log.rounds) models.add(round.model);
    const outcome = score(task, result);
    record?.(trialEntry(task.id, group, result.log, outcome));
    return outcome;
  }
  const feedback = await run("feedback", llm);
  const control = await run("control", (request) =>
    llm({
      ...request,
      messages: request.messages.filter((m) => !isCheckerMessage(m)),
    }),
  );
  return { task, feedback, control, models: [...models] };
}
