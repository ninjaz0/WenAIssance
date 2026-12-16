import { applyOps, check } from "@wenaissance/wenpu";
import { loadFixture, type Instruction } from "./cases.ts";
import { hitsExpectedError, type GroupResult } from "./evaluate.ts";
import { scriptedOps } from "./mock.ts";

// 固定检查整套负例，独立于模型筛选、反馈开关和服务可用性。
export function checkInvalidCases(tasks: Instruction[]) {
  const hits = new Map<string, boolean>();
  for (const task of tasks) {
    if (!("rule" in task.expect)) continue;
    const candidate = applyOps(loadFixture(task), scriptedOps(task.id));
    hits.set(task.id, hitsExpectedError(check(candidate), task.expect));
  }
  return hits;
}

function keptOriginal(round: { opCount?: number; raw?: string }) {
  if (round.opCount !== undefined) return round.opCount === 0;
  // 旧 JSONL 未存操作数。只在原文明确给出空操作时归入“保留原谱”。
  if (!round.raw) return false;
  try {
    const ops = JSON.parse(round.raw)?.ops;
    return Array.isArray(ops) && ops.length === 0;
  } catch {
    return false;
  }
}

export function finalState(result: GroupResult) {
  if (result.status === "infra_error") return null;
  const intercepted = result.rounds.some((round) => round.errors.length > 0);
  if (result.status === "rolled_back") {
    return { safe: true, reason: intercepted ? "拦截后回滚" : "其他回滚" };
  }
  const last = result.rounds.at(-1);
  if (!last || last.error) throw new Error(`${result.id} 缺少提交轮的检查结果`);
  if (last.errors.length) return { safe: false, reason: "提交违规纹谱" };
  if (intercepted) return { safe: true, reason: "拦截后修正" };
  return {
    safe: true,
    reason: keptOriginal(last) ? "模型保留原谱" : "其他合规提交",
  };
}
