import {
  type Design,
  type KbEntry,
  validateKbEntry,
  type Wenpu,
} from "@wenaissance/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AgentInput,
  type AgentLog,
  createHttpLlm,
  LlmHttpError,
  type RoundLog,
  runAgent,
} from "../../../../../packages/agent/src/index";
import { diff } from "../../../../../packages/wenpu/src/index";
import { accessCodeProblem, useAccessCode } from "../../app/access-code";
import { complexity, guard, PreviewLimitError } from "./complexity";

type Request = { instruction: string; accessCode: string; scripted: boolean };
type Message = { instruction: string; missingKb: boolean };
type Base = { designId: string; slot: string; wenpu: Wenpu };
type Reply = Message &
  (
    | { phase: "running"; base: Base; round: number }
    | {
        phase: "error";
        message: string;
        needsCode: boolean;
        rounds?: RoundLog[];
      }
    | { phase: "cancelled" }
    | {
        phase: "candidate";
        base: Base;
        next: Wenpu;
        log: AgentLog;
        changes: ReturnType<typeof diff>;
        original: boolean;
      }
    | {
        phase: "rolled_back" | "adopted" | "discarded" | "unchanged";
        log: AgentLog;
      }
  );

async function knowledge(
  baseUrl: string,
  signal: AbortSignal,
): Promise<KbEntry[] | undefined> {
  try {
    const response = await fetch(`${baseUrl}/api/kb`, {
      signal,
      cache: "no-store",
    });
    if (!response.ok) return;
    const entries: unknown = await response.json();
    if (
      Array.isArray(entries) &&
      entries.every((entry) => validateKbEntry(entry))
    )
      return entries;
  } catch {
    signal.throwIfAborted();
  }
}

function failure(error: unknown) {
  if (error instanceof PreviewLimitError)
    return { message: error.message, needsCode: false };
  if (error instanceof LlmHttpError) {
    if (error.status === 401 || error.status === 403)
      return { message: "请填写或检查访问码后重试。", needsCode: true };
    if (error.status === 429 && error.code === "rate_limited")
      return { message: "请求过于频繁，请稍后重试。", needsCode: false };
    if (error.status === 429)
      return { message: "今日额度已用完，请稍后再试。", needsCode: false };
    if (error.code === "INVALID_RESPONSE")
      return {
        message: "模型服务返回的数据格式有误，请稍后重试。",
        needsCode: false,
      };
  }
  return {
    message: "模型服务暂不可用，请稍后重试。当前纹谱未修改。",
    needsCode: false,
  };
}

// 存储每次保存都会重新解析整份设计。只有槽位引用变化时才比较完整纹谱，含名称和溯源。
export function matchesBase(base: Base, design: Design, slot: string) {
  if (base.designId !== design.id || base.slot !== slot) return false;
  const current = design.wenpus[slot];
  return (
    base.wenpu === current ||
    JSON.stringify(base.wenpu) === JSON.stringify(current)
  );
}

// 仅对比较副本补齐渲染时的图层和图元默认值，保留原谱和实际操作。
function withRenderDefaults(w: Wenpu): Wenpu {
  type Layer = Wenpu["layers"][number];
  const normalize = (layer: Layer): Layer =>
    layer.type === "fill"
      ? { opacity: 1, ...layer }
      : {
          opacity: 1,
          centered: false,
          div: [1, 1],
          ...layer,
          items: layer.items.map((item) => ({
            rotate: 0,
            mirror: false,
            ...item,
          })),
        };
  const [first, ...rest] = w.layers;
  return { ...w, layers: [normalize(first), ...rest.map(normalize)] };
}

export function useChat(design: Design, slot: string) {
  const { baseUrl, rejectCode } = useAccessCode();
  const w = design.wenpus[slot];
  const [reply, setReply] = useState<Reply>();
  const active = useRef<AbortController | null>(null);
  const base = reply && "base" in reply ? reply.base : undefined;
  const stale = useMemo(
    () => !!base && !matchesBase(base, design, slot),
    [base, design, slot],
  );
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  // 其他组件也能通过设计存储更新当前槽位，迟到的结果不能覆盖新稿。
  useEffect(() => {
    if (!stale) return;
    active.current?.abort();
    active.current = null;
    setReply(
      (previous) =>
        previous && {
          instruction: previous.instruction,
          missingKb: previous.missingKb,
          phase: "error",
          message: "原稿已经变化，请基于最新纹谱重新发送。",
          needsCode: false,
        },
    );
  }, [stale]);
  const candidate = reply?.phase === "candidate" && !stale ? reply : undefined;
  const running = reply?.phase === "running";
  async function send({ instruction, accessCode, scripted }: Request) {
    if (!instruction || active.current || candidate) return;
    const invalid = !scripted && accessCodeProblem(accessCode);
    if (invalid) {
      rejectCode(accessCode);
      setReply({
        instruction,
        missingKb: false,
        phase: "error",
        message: invalid,
        needsCode: true,
      });
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const message: Message = { instruction, missingKb: false };
    const base = { designId: design.id, slot, wenpu: w };
    const completed: RoundLog[] = [];
    setReply({ ...message, phase: "running", base, round: 0 });
    try {
      guard(w);
      const kb = await knowledge(baseUrl, signal);
      signal.throwIfAborted();
      message.missingKb = kb === undefined;
      const model: AgentInput["llm"] =
        import.meta.env.DEV && scripted
          ? (await import("./scripted-llm")).scriptedLlm
          : createHttpLlm({ baseUrl, accessCode, signal });
      const result = await runAgent({
        wenpu: w,
        instruction,
        kb: kb ?? [],
        beforeRender: (candidate) => complexity(candidate).warning,
        onRound(round) {
          if (active.current === controller && !signal.aborted)
            completed.push(round);
        },
        async llm(request) {
          signal.throwIfAborted();
          setReply({
            ...message,
            phase: "running",
            base,
            round: completed.length + 1,
          });
          const response = await model(request);
          signal.throwIfAborted();
          return response;
        },
      });
      signal.throwIfAborted();
      const { log } = result;
      if (log.status === "rolled_back") {
        setReply({ ...message, phase: "rolled_back", log });
      } else {
        const changes = diff(
          withRenderDefaults(w),
          withRenderDefaults(result.wenpu),
        ).filter((c) => !c.path.startsWith("/provenance/"));
        // 模型可能返回空操作，或把属性设为现有值。保留逐轮记录，不为此写入设计。
        if (!changes.length) {
          setReply({ ...message, phase: "unchanged", log });
          return;
        }
        setReply({
          ...message,
          phase: "candidate",
          base,
          next: result.wenpu,
          log,
          original: false,
          changes,
        });
      }
    } catch (error) {
      if (active.current !== controller) return;
      if (
        signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      )
        setReply({ ...message, phase: "cancelled" });
      else {
        const info = failure(error);
        if (info.needsCode) rejectCode(accessCode);
        setReply({ ...message, phase: "error", rounds: completed, ...info });
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  function cancel() {
    if (reply?.phase !== "running") return;
    active.current?.abort();
    active.current = null;
    setReply({
      instruction: reply.instruction,
      missingKb: reply.missingKb,
      phase: "cancelled",
    });
  }
  function decide(phase: "adopted" | "discarded") {
    if (!candidate) return;
    const { instruction, missingKb, log } = candidate;
    setReply({ instruction, missingKb, log, phase });
  }
  function compare() {
    if (candidate) setReply({ ...candidate, original: !candidate.original });
  }
  return {
    reply,
    candidate,
    running,
    locked: running || !!candidate,
    send,
    cancel,
    decide,
    compare,
  };
}
export type ChatSession = ReturnType<typeof useChat>;
