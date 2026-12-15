import type { LineageStep, Op, Wenpu } from "./types.ts";

const actions: Record<Op["op"], string> = {
  set_group: "换群",
  set_repeat: "调整花回",
  set_div: "调整等分",
  set_centered: "调整带心",
  add_item: "新增实例",
  remove_item: "移除实例",
  transform_item: "调整实例",
  replace_motif: "设置母题",
  set_gen_param: "调整生成器参数",
  set_color: "换色",
  swap_palette: "替换色卡",
  add_layer: "新增图层",
  remove_layer: "移除图层",
  reorder_layer: "调整图层顺序",
  set_layer: "调整图层属性",
  set_craft: "调整工艺",
  add_source: "登记来源",
};

const fineEdits = new Set<Op["op"]>([
  "transform_item",
  "set_color",
  "set_gen_param",
  "set_layer",
  "set_div",
  "set_repeat",
  "set_craft",
]);

function orderedSteps(log: Wenpu["provenance"]) {
  // 没有操作区间的说明跟在同一参与方的上一步后面，初稿说明排在操作之前。
  const position = { ai: -1, human: -1 };
  const entries = [
    ...log.ai.map((step) => ({
      actor: "ai" as const,
      step,
      model: step.model,
    })),
    ...log.human.map((step) => ({
      actor: "human" as const,
      step,
      model: null,
    })),
  ]
    .map((entry) => {
      const { actor, step } = entry;
      if (step.ops) position[actor] = step.ops[0];
      return { entry, index: position[actor] };
    })
    .sort((a, b) => a.index - b.index)
    .map((e) => e.entry);
  // 只重排有时间的记录。时间相同时保持日志顺序，未标时间的记录保留位置。
  const timed = entries
    .filter((e) => e.step.at)
    .sort((a, b) => Date.parse(a.step.at ?? "") - Date.parse(b.step.at ?? ""));
  let cursor = 0;
  return entries.map((e) => (e.step.at ? timed[cursor++] : e));
}

export function lineageSteps(log: Wenpu["provenance"]): LineageStep[] {
  const result: LineageStep[] = [];
  let previous: Op["op"] | undefined;
  const notes = new Set<string>();
  for (const { step, ...author } of orderedSteps(log)) {
    const { ops, at, note } = step;
    const kinds = new Set<Op["op"]>();
    if (ops && ops[0] < ops[1] && ops[1] <= log.ops.length)
      for (let i = ops[0]; i < ops[1]; i++) kinds.add(log.ops[i].op);
    const [kind] = kinds;
    const edit =
      author.actor === "human" && kinds.size === 1 && fineEdits.has(kind)
        ? kind
        : undefined;
    const last = result.at(-1);
    if (edit && edit === previous && ops && last?.ops?.[1] === ops[0]) {
      last.ops[1] = ops[1];
      last.count++;
      last.action = `${actions[edit]} ${last.count} 次`;
      if (note && !notes.has(note)) {
        notes.add(note);
        last.note = [...notes].join("、");
      }
    } else {
      notes.clear();
      if (note) notes.add(note);
      result.push({
        ...author,
        at: at ?? null,
        ops: ops ? [...ops] : null,
        action: kinds.size
          ? [...kinds].map((k) => actions[k]).join("、")
          : ops
            ? "操作区间无效"
            : "登记说明",
        note: note ?? null,
        count: 1,
      });
    }
    previous = edit;
  }
  return result;
}
