import type { Wenpu } from "@wenaissance/contracts";
import { runProposalLoop } from "./run.ts";
import type { AgentInput, RoundLog } from "./types.ts";
import {
  shortlist,
  selectWish,
  type WishChoice,
  wishInstruction,
  wishPrompt,
} from "./wish-match.ts";
import { blank, recipe } from "./wish-recipe.ts";

export type WishResult =
  | { status: "blocked"; message: string }
  | { status: "rolled_back"; message: string; rounds: RoundLog[] }
  | {
      status: "passed";
      wenpu: Wenpu;
      choices: WishChoice[];
      rounds: RoundLog[];
    };

export async function runWish({
  wish,
  kb,
  colors,
  llm,
  onRound,
  beforeRender,
}: Pick<AgentInput, "llm" | "onRound" | "beforeRender"> & {
  wish: string;
  kb: unknown;
  colors: string[];
}): Promise<WishResult> {
  const instruction = wish.trim();
  const candidates = shortlist(instruction, kb);
  if (typeof candidates === "string")
    return { status: "blocked", message: candidates };

  let choices: WishChoice[] = [];
  const result = await runProposalLoop(
    {
      wenpu: blank(instruction, colors),
      instruction: wishInstruction(instruction, candidates),
      kb: candidates.map(({ entry }) => entry),
      llm,
      onRound,
      beforeRender,
    },
    {
      prompt: wishPrompt,
      retry: "请按原格式重新提交完整选择和花回尺寸。",
      parse(raw) {
        const selection = selectWish(raw, candidates);
        choices = selection.choices;
        return {
          ops: recipe(
            choices.map((choice) => choice.id),
            selection.repeatMm,
          ),
          note: choices
            .map(
              ({ placement, id, name, reason, quote, citation }) =>
                `${placement} · ${name}（${id}）${reason}原文「${quote}」 出处 ${citation}`,
            )
            .join("\n"),
        };
      },
    },
  );
  const { log } = result;
  if (log.status === "rolled_back")
    return { status: "rolled_back", message: log.reason, rounds: log.rounds };
  return { status: "passed", choices, wenpu: result.wenpu, rounds: log.rounds };
}
