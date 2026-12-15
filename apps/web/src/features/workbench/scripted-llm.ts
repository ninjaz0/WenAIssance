import type { Op } from "@wenaissance/contracts";
import { colorSets } from "@wenaissance/ui";
import {
  type AgentInput,
  isCheckerMessage,
} from "../../../../../packages/agent/src/index";

// 只用于开发演示。第二轮必须收到上轮真实诊断才改群，每轮都提交完整操作。
export const scriptedLlm: AgentInput["llm"] = async ({ messages }) => {
  const repair = messages.some(
    (m) =>
      isCheckerMessage(m) &&
      m.content.includes("上轮候选") &&
      m.content.includes("S001"),
  );
  const ops: Op[] = [
    { op: "set_group", layer: "main", group: repair ? "p1" : "pg" },
    { op: "set_centered", layer: "main", centered: true },
    {
      op: "set_color",
      color: "ink",
      hex: colorSets[1].colors[1],
    },
  ];
  return {
    model: "demo-repair",
    choices: [{ message: { content: JSON.stringify({ ops }) } }],
  };
};
