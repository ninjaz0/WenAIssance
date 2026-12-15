import { isDeepStrictEqual } from "node:util";
import {
  isCheckerMessage,
  LlmHttpError,
  runAgent,
  type AgentInput,
  type ChatResponse,
  type AgentResult,
} from "@wenaissance/agent";
import type { Diagnostic, Wenpu } from "@wenaissance/wenpu";
import { type Instruction, loadFixture } from "./cases.ts";

export type Score = {
  passed: boolean;
  first: boolean;
  repairs: number;
  checked: number;
  violations: number;
  detail: string;
};

export type Outcome = Score | { passed: null; detail: string };

export type Row = {
  task: Instruction;
  feedback: GroupResult;
  control: GroupResult;
  models: string[];
};

export function hitsExpectedError(
  diagnostics: Diagnostic[],
  expected: Extract<Instruction["expect"], { rule: string }>,
) {
  return diagnostics.some(
    (d) =>
      d.level === "error" &&
      d.rule === expected.rule &&
      d.path === expected.path &&
      isDeepStrictEqual(d.suggest, expected.suggest),
  );
}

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
      hitsExpectedError(round.diagnostics, expected),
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

export type Group = "feedback" | "control";

function usageOf({ usage }: Pick<ChatResponse, "usage">) {
  return usage
    ? {
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        total_tokens: usage.total_tokens,
      }
    : null;
}

type Call = {
  round: number;
  elapsedMs: number;
  model: string;
  usage: ReturnType<typeof usageOf>;
};

function transportError(error: unknown) {
  if (error instanceof LlmHttpError) {
    const { status, code, message } = error;
    if (status === 408) return "timeout";
    if (status < 500 || status >= 600) return;
    if (code === "llm_timeout") return "timeout";
    if (code === "llm_unreachable") return "network";
    if (code === "llm_error") {
      // 视觉服务把上游 4xx 和 5xx 都包装成 502，只有固定消息保留原状态码。
      const upstream = /^模型接口返回 (\d{3})$/.exec(message)?.[1];
      if (upstream === "408") return "timeout";
      if (upstream?.startsWith("5")) return `HTTP ${upstream}`;
      return;
    }
    // 普通网关错误可重试。llm_not_configured 等业务错误或未知格式会停止评测。
    if (code === `HTTP_${status}` || code === "unavailable")
      return `HTTP ${status}`;
    return;
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError")
      return "timeout";
    if (error instanceof TypeError && error.message === "fetch failed")
      return "network";
    if (
      "code" in error &&
      typeof error.code === "string" &&
      /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_.*)$/.test(
        error.code,
      )
    )
      return "network";
  }
}

export async function evaluateGroup(
  task: Instruction,
  group: Group,
  llm: AgentInput["llm"],
) {
  const { id, instruction } = task;
  const failedAttempts: { reason: string; rounds: Call[] }[] = [];
  for (let retries = 0; ; retries++) {
    // runAgent 在请求异常时不会返回日志，单独保留被中断尝试的已用轮次和用量。
    const calls: Call[] = [];
    const call: AgentInput["llm"] = async (request) => {
      const started = performance.now();
      const stat: Call = {
        round: calls.length + 1,
        elapsedMs: 0,
        model: request.model,
        usage: null,
      };
      calls.push(stat);
      try {
        const response = await llm(
          group === "feedback"
            ? request
            : {
                ...request,
                messages: request.messages.filter((m) => !isCheckerMessage(m)),
              },
        );
        stat.model = response.model || request.model;
        stat.usage = usageOf(response);
        return response;
      } finally {
        stat.elapsedMs = performance.now() - started;
      }
    };
    const base = { id, group, retries, failedAttempts };
    try {
      const result = await runAgent({
        wenpu: loadFixture(task),
        instruction,
        llm: call,
      });
      const outcome = score(task, result);
      return {
        ...base,
        ...outcome,
        status: result.log.status,
        rounds: result.log.rounds.map((round, i) => {
          const errors = round.diagnostics.filter((d) => d.level === "error");
          return {
            round: i + 1,
            elapsedMs: round.elapsedMs,
            model: round.model,
            usage: usageOf(round),
            errors,
            error: round.error,
            opCount: round.ops.length,
            raw:
              !outcome.passed || round.error || errors.length
                ? round.raw
                : undefined,
          };
        }),
      };
    } catch (error) {
      const reason = transportError(error);
      if (!reason) throw error;
      failedAttempts.push({ reason, rounds: calls });
      if (retries === 2) {
        return {
          ...base,
          status: "infra_error" as const,
          passed: null,
          detail: `infra_error（${reason}，已重试 ${retries} 次）`,
          rounds: [],
        };
      }
    }
  }
}

export type GroupResult = Awaited<ReturnType<typeof evaluateGroup>>;
