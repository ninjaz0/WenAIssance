import {
  appendFileSync,
  existsSync,
  readFileSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import type { AgentInput } from "@wenaissance/agent";
import type { Instruction } from "./cases.ts";
import { evaluateGroup, type GroupResult, type Row } from "./evaluate.ts";

type Mode = "mock" | "http";
type Entry = GroupResult & { llm: Mode };

function complete(entry: Entry) {
  if (
    !entry?.id ||
    !["feedback", "control"].includes(entry.group) ||
    !Number.isSafeInteger(entry.retries) ||
    !Array.isArray(entry.failedAttempts) ||
    !Array.isArray(entry.rounds) ||
    typeof entry.detail !== "string"
  )
    return false;
  if (entry.status === "infra_error")
    return (
      entry.passed === null &&
      entry.retries === 2 &&
      entry.failedAttempts.length === 3
    );
  return (
    (entry.status === "passed" || entry.status === "rolled_back") &&
    typeof entry.passed === "boolean" &&
    typeof entry.first === "boolean" &&
    Number.isSafeInteger(entry.checked) &&
    Number.isSafeInteger(entry.violations) &&
    entry.failedAttempts.length === entry.retries &&
    entry.rounds.length > 0 &&
    entry.rounds.length === entry.repairs + 1 &&
    entry.rounds.every(
      (r, i) =>
        r.round === i + 1 &&
        Number.isFinite(r.elapsedMs) &&
        Array.isArray(r.errors) &&
        (r.opCount === undefined ||
          (Number.isSafeInteger(r.opCount) && r.opCount >= 0)),
    )
  );
}

function readEntries(path: string, llm: Mode) {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const entries = new Map<string, Entry>();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line);
    } catch {
      if (index !== lines.length - 1)
        throw new Error(`JSONL 第 ${index + 1} 行损坏`);
      // 异常退出可能只写入最后一行的前半段，保留此前所有完整行。
      truncateSync(
        path,
        Buffer.byteLength(text.slice(0, text.lastIndexOf("\n") + 1)),
      );
      console.warn(`已丢弃 JSONL 末尾写入中断的第 ${index + 1} 行`);
      return entries;
    }
    if (!complete(entry) || entry.llm !== llm)
      throw new Error(`JSONL 第 ${index + 1} 行结果不完整或模型模式不一致`);
    const key = `${entry.id}/${entry.group}`;
    if (entries.has(key)) throw new Error(`JSONL 中 ${key} 重复`);
    entries.set(key, entry);
  }
  if (text && !text.endsWith("\n")) appendFileSync(path, "\n");
  return entries;
}

export async function runGroups(
  path: string,
  { llm, tasks, resume }: { llm: Mode; tasks: Instruction[]; resume: boolean },
  provider: (id: string) => AgentInput["llm"],
): Promise<Row[]> {
  if (!resume || !existsSync(path)) writeFileSync(path, "", { mode: 0o600 });
  const done = readEntries(path, llm);
  for (const task of tasks) {
    for (const group of ["feedback", "control"] as const) {
      const key = `${task.id}/${group}`;
      if (done.has(key)) continue;
      const result = await evaluateGroup(task, group, provider(task.id));
      appendFileSync(path, `${JSON.stringify({ llm, ...result })}\n`, {
        flush: true,
      });
      console.log(
        `${key} ${result.status}，得分 ${result.passed ?? "不计"}，轮数 ${result.rounds.length}，重试 ${result.retries}`,
      );
    }
  }

  // 即使本次没有发出请求，也能从断点重新生成两种报告。
  const entries = readEntries(path, llm);
  return tasks.map((task) => {
    const feedback = entries.get(`${task.id}/feedback`);
    const control = entries.get(`${task.id}/control`);
    if (!feedback || !control) throw new Error(`缺少 ${task.id} 的分组结果`);
    const models = [...feedback.rounds, ...control.rounds].map((r) => r.model);
    return { task, feedback, control, models };
  });
}
