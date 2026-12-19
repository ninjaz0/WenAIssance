import { applyOps, check, OpError, renderTile } from "@wenaissance/wenpu";
import { layerFormat } from "./layer-format.ts";
import { parseProposal } from "./output.ts";
import { makeRequest, systemPrompt } from "./prompt.ts";
import type { AgentInput, AgentResult, RoundLog } from "./types.ts";

function failure(round: RoundLog) {
  return (
    round.error ??
    round.diagnostics
      .filter((d) => d.level === "error")
      .map((d) => `${d.rule} ${d.message}`)
      .join("；")
  );
}

export function runAgent(input: AgentInput): Promise<AgentResult> {
  return runProposalLoop(input, {
    prompt: systemPrompt,
    parse: parseProposal,
    firstHint: layerFormat(input.instruction, input.wenpu.layers),
  });
}

// 两个入口各自限定模型的输出，共用操作执行、展开前检查和回滚。
export async function runProposalLoop(
  {
    wenpu,
    instruction,
    kb = [],
    llm,
    maxRounds = 4,
    onRound,
    beforeRender,
  }: AgentInput,
  proposal: {
    prompt: typeof systemPrompt;
    parse: typeof parseProposal;
    firstHint?: string;
    retry?: string;
  },
): Promise<AgentResult> {
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) {
    throw new RangeError("maxRounds 必须为正整数");
  }
  const verified = kb.filter((entry) => entry.verified.status === "verified");
  const ctx = { kb: verified };
  const system = proposal.prompt(wenpu, verified);
  const initial = check(wenpu, ctx);
  const rounds: RoundLog[] = [];

  while (rounds.length < maxRounds) {
    const start = performance.now();
    const previous = rounds.at(-1);
    const feedback =
      previous && !previous.error ? previous.diagnostics : initial;
    const request = makeRequest(
      system,
      instruction,
      feedback,
      previous,
      proposal.retry,
    );
    if (!previous && proposal.firstHint) {
      request.messages.push({ role: "user", content: proposal.firstHint });
    }
    // 服务错误交给调用方处理，重复生成操作无法修复鉴权或配额问题。
    const response = await llm(request);
    const round: RoundLog = {
      request: {
        model: request.model,
        wenpuId: wenpu.id,
        instruction,
        kbIds: verified.map((entry) => entry.id),
        rules: feedback.map((d) => d.rule),
      },
      model: response.model?.trim() || request.model,
      raw: response.choices[0]?.message.content ?? "",
      ops: [],
      diagnostics: [],
      usage: response.usage,
      elapsedMs: 0,
    };
    rounds.push(round);
    try {
      const { ops, note } = proposal.parse(round.raw);
      round.ops = ops;
      const candidate = applyOps(wenpu, ops, {
        actor: "ai",
        model: round.model,
        note,
        at: new Date().toISOString(),
      });
      const blocked = beforeRender?.(candidate);
      if (blocked) {
        round.error = blocked;
        break;
      }
      renderTile(candidate);
      round.diagnostics = check(candidate, ctx);
      if (!failure(round)) {
        return {
          wenpu: candidate,
          ops,
          diagnostics: round.diagnostics,
          rounds: rounds.length,
          passedFirstTry: rounds.length === 1,
          log: { status: "passed", rounds },
        };
      }
    } catch (error) {
      if (error instanceof OpError) {
        round.error = `ops[${error.index}] ${error.op.op} 执行失败，${error.message}。`;
      } else if (error instanceof SyntaxError) {
        round.error = `JSON 解析失败，${error.message}。`;
      } else {
        round.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      round.elapsedMs = performance.now() - start;
      onRound?.(structuredClone(round));
    }
  }

  const last = rounds[rounds.length - 1];
  return {
    wenpu,
    ops: [],
    diagnostics: last.diagnostics,
    rounds: rounds.length,
    passedFirstTry: false,
    log: {
      status: "rolled_back",
      reason: `已回滚到原谱。第 ${rounds.length} 轮未通过，${failure(last)}`,
      rounds,
    },
  };
}
