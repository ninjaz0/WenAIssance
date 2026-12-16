import { isCheckerMessage, type AgentInput } from "@wenaissance/agent";
import type { Craft, Item, Op } from "@wenaissance/wenpu";

const group = (group: string, layer = "main"): Op => ({
  op: "set_group",
  layer,
  group,
});
const centered = (centered: boolean): Op => ({
  op: "set_centered",
  layer: "main",
  centered,
});
const color = (color: string, hex: string): Op => ({
  op: "set_color",
  color,
  hex,
});
const ground = (color: string): Op => ({
  op: "set_layer",
  layer: "ground",
  color,
});
const craft = (craft: Craft): Op => ({ op: "set_craft", craft });
const repeat = (w: number, h: number): Op => ({ op: "set_repeat", w, h });
const transform = (
  index: number,
  values: Partial<Item>,
  layer = "main",
): Op => ({ op: "transform_item", layer, index, ...values });
const replace = (
  motif: string,
  gen: string,
  params: Record<string, unknown>,
  fills = ["ink"],
): Op => ({
  op: "replace_motif",
  motif,
  def: { kind: "gen", gen, params, fills },
});

// 只按编号返回预写操作，不读取断言，也不模拟检查器。
const scripts: Record<string, Op[]> = {
  "structure-01": [group("p4m")],
  "structure-02": [group("p4g", "diaper")],
  "structure-03": [group("p2mm", "band")],
  "structure-04": [group("C8", "medallion")],
  "structure-05": [{ op: "set_div", layer: "main", div: [3, 2] }],
  "structure-06": [group("pm")],
  "structure-07": [centered(true)],
  "structure-08": [group("p4g"), centered(false)],
  "color-01": [color("ink", "#16345A")],
  "color-02": [color("paper", "#F3DFC4")],
  "color-03": [ground("ink")],
  "color-04": [color("paper", "#192D43"), color("ink", "#EAC57D")],
  "color-05": [
    {
      op: "set_color",
      color: "ink",
      hex: "#8C3731",
      name: "砖红",
      approx: true,
    },
  ],
  "color-06": [color("gold", "#D8A044"), ground("gold")],
  "motif-01": [replace("fret", "rosette", { n: 6, layers: 1 })],
  "motif-02": [replace("flower", "meander", { turns: 3 })],
  "motif-03": [replace("fret", "wan", { direction: "left" })],
  "motif-04": [replace("kite", "tortoise", { double: true })],
  "motif-05": [replace("diamond", "rosette", { n: 12 }, ["ink", "paper"])],
  "motif-06": [
    { op: "remove_item", layer: "main", index: 1 },
    {
      op: "add_item",
      layer: "main",
      item: { motif: "fret", at: [0.2, 0.4], size: 16 },
    },
  ],
  "param-01": [{ op: "set_gen_param", motif: "flower", params: { n: 16 } }],
  "param-02": [{ op: "set_gen_param", motif: "fret", params: { turns: 5 } }],
  "param-03": [{ op: "set_layer", layer: "diaper", opacity: 0.6 }],
  "param-04": [transform(0, { rotate: 75 })],
  "param-05": [transform(1, { at: [0.25, 0.75] })],
  "param-06": [transform(0, { mirror: true, size: 8 }, "band")],
  "param-07": [transform(0, { size: 12 })],
  "craft-01": [craft({ process: "rotary", screen_mm: 640 })],
  "craft-02": [craft({ dpi: 600 })],
  "craft-03": [craft({ process: "flat", max_colors: 2 })],
  "craft-04": [craft({ process: "rotary", screen_mm: 600 })],
  "craft-05": [craft({ min_line_mm: 0.2, dpi: 254 })],
  "craft-06": [craft({ dpi: 254 }), transform(0, { size: 1.6 })],
  "craft-07": [craft({ process: "rotary", screen_mm: 720, max_colors: 2 })],
  "invalid-01": [repeat(120, 80)],
  "invalid-02": [group("p4m"), centered(true)],
  "invalid-03": [{ op: "set_div", layer: "band", div: [4, 3] }],
  "invalid-04": [ground("missing")],
  "invalid-05": [craft({ process: "rotary", screen_mm: 640 }), repeat(80, 79)],
  "invalid-06": [craft({ process: "rotary", screen_mm: 630 })],
};

// 三条脚本只有收到对应错误才补齐缺失操作，用来核对反馈开关。
const repairs: Record<string, { rule: string; op: Op }> = {
  "structure-06": { rule: "S001", op: centered(false) },
  "structure-08": { rule: "S001", op: repeat(160, 80) },
  "craft-04": { rule: "C002", op: repeat(80, 75) },
};

export function scriptedOps(id: string): Op[] {
  if (!Object.hasOwn(scripts, id)) throw new Error(`缺少 ${id} 的 mock 脚本`);
  return [...scripts[id]];
}

export function mockLlm(id: string): AgentInput["llm"] {
  const script = scriptedOps(id);
  return async ({ messages }) => {
    const ops = [...script];
    const repair = repairs[id];
    if (
      repair &&
      messages.some(
        (m) => isCheckerMessage(m) && m.content.includes(repair.rule),
      )
    ) {
      ops.push(repair.op);
    }
    return {
      model: "mock",
      choices: [{ message: { content: JSON.stringify({ ops }) } }],
    };
  };
}
