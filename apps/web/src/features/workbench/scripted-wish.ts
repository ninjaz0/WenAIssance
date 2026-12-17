import {
  type AgentInput,
  isCheckerMessage,
} from "../../../../../packages/agent/src/index";

// 只换模型。选用真实候选里的首条，收到 C002 后再修正花回，不内置演示知识。
export const scriptedWish: AgentInput["llm"] = async ({ messages }) => {
  const { id, quote, citations } = JSON.parse(messages[1].content).options[0];
  const repaired = messages.some(
    (message) => isCheckerMessage(message) && message.content.includes("C002"),
  );
  const content = JSON.stringify({
    motifs: [{ id, quote, citation: citations[0] }],
    repeatMm: repaired ? 160 : 150,
  });
  return { model: "demo-wish", choices: [{ message: { content } }] };
};
