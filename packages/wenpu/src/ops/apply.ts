import { createValidator, schemas } from "@wenaissance/contracts";
import type {
  Wenpu,
  Op,
  ApplyMeta,
  HumanStep,
  PatternLayer,
  WallpaperGroup,
  FriezeGroup,
} from "../types.ts";
import { parse } from "../parse.ts";
import { groups, friezeGroups, parseRosetteGroup } from "../symmetry/index.ts";

export class OpError extends Error {
  index: number;
  op: Op;
  constructor(index: number, op: Op, message: string) {
    super(message);
    this.name = "OpError";
    this.index = index;
    this.op = op;
  }
}

const validOp = createValidator()
  .addSchema(Object.values(schemas))
  .compile<Op>({ $ref: `${schemas.wenpu.$id}#/$defs/op` });

function position(i: number, length: number, inserting = false) {
  if (!Number.isInteger(i) || i < 0 || i >= length + Number(inserting))
    throw new Error(`下标 ${i} 越界，当前长度为 ${length}`);
  return i;
}
function setGroup(layer: PatternLayer, group: string) {
  if (layer.type === "rosette") {
    parseRosetteGroup(group);
    layer.group = group;
  } else if (layer.type === "wallpaper" && Object.hasOwn(groups, group)) {
    layer.group = group as WallpaperGroup;
  } else if (layer.type === "frieze" && Object.hasOwn(friezeGroups, group)) {
    layer.group = group as FriezeGroup;
  } else throw new Error(`群 ${group} 与图层类型 ${layer.type} 不匹配`);
}

function execute(w: Wenpu, op: Op) {
  switch (op.op) {
    case "set_repeat":
      w.repeat = { ...w.repeat, w: op.w, h: op.h };
      return;
    case "replace_motif":
      w.motifs = { ...w.motifs, [op.motif]: op.def };
      return;
    case "set_gen_param": {
      const motif = w.motifs[op.motif];
      if (!Object.hasOwn(w.motifs, op.motif) || motif.kind !== "gen")
        throw new Error(`找不到生成器母题 ${op.motif}`);
      motif.params = { ...motif.params, ...op.params };
      return;
    }
    case "set_color": {
      let color = w.palette.find((c) => c.id === op.color);
      if (!color) {
        color = { id: op.color, hex: op.hex };
        w.palette.push(color);
      }
      color.hex = op.hex;
      if (op.name !== undefined) color.name = op.name;
      if (op.approx !== undefined) color.approx = op.approx;
      return;
    }
    case "swap_palette":
      w.palette = op.palette;
      return;
    case "add_layer":
      w.layers.splice(
        position(op.index ?? w.layers.length, w.layers.length, true),
        0,
        op.def,
      );
      return;
    case "set_craft":
      w.craft = { ...w.craft, ...op.craft };
      return;
    case "add_source": {
      const i = w.sources.findIndex((s) => s.id === op.source.id);
      if (i < 0) w.sources.push(op.source);
      else w.sources[i] = op.source;
      return;
    }
  }
  const i = w.layers.findIndex((l) => l.id === op.layer);
  const layer = w.layers[i];
  if (!layer) throw new Error(`找不到图层 ${op.layer}`);
  if (op.op === "remove_layer") {
    w.layers.splice(i, 1);
    return;
  }
  if (op.op === "reorder_layer") {
    position(op.index, w.layers.length);
    w.layers.splice(i, 1);
    w.layers.splice(op.index, 0, layer);
    return;
  }
  if (op.op === "set_layer") {
    if (op.color !== undefined) {
      if (layer.type !== "fill") throw new Error("只有底色层可以设置底色");
      layer.color = op.color;
    }
    if (op.opacity !== undefined) layer.opacity = op.opacity;
    return;
  }
  if (layer.type === "fill")
    throw new Error("底色层不能设置群、等分、带心或实例");
  const items = layer.items;
  switch (op.op) {
    case "set_group":
      setGroup(layer, op.group);
      break;
    case "set_div":
      layer.div = op.div;
      break;
    case "set_centered":
      layer.centered = op.centered;
      break;
    case "add_item":
      items.splice(
        position(op.index ?? items.length, items.length, true),
        0,
        op.item,
      );
      break;
    case "remove_item":
      items.splice(position(op.index, items.length), 1);
      break;
    case "transform_item": {
      const item = items[position(op.index, items.length)];
      if (op.at !== undefined) item.at = op.at;
      if (op.size !== undefined) item.size = op.size;
      if (op.rotate !== undefined) item.rotate = op.rotate;
      if (op.mirror !== undefined) item.mirror = op.mirror;
      break;
    }
  }
}

export function applyOps(w: Wenpu, ops: Op[], meta?: ApplyMeta): Wenpu {
  const result = structuredClone(w);
  const log = result.provenance;
  const start = log.ops.length;
  let index = 0;
  let emptyLayerIndex = -1;
  let overflowIndex = -1;
  try {
    if (meta?.actor === "ai" && !meta.model?.trim())
      throw new Error("AI 步骤必须填写模型名");
    for (const op of ops) {
      if (!validOp(op))
        throw new Error(`第 ${index + 1} 条操作的参数不符合契约`);
      // 工作副本与日志分开复制，后续修改不能回写早先的定义。
      execute(result, structuredClone(op));
      if (op.op === "remove_layer" && !result.layers.length)
        emptyLayerIndex = index;
      if (result.palette.length <= 12) overflowIndex = -1;
      else if (overflowIndex < 0) overflowIndex = index;
      log.ops.push(structuredClone(op));
      index++;
    }
    if (!result.layers.length) {
      index = emptyLayerIndex;
      throw new Error("至少保留一个图层");
    }
    if (overflowIndex >= 0) {
      index = overflowIndex;
      throw new Error("色卡最多允许 12 色");
    }
    index = Math.max(0, index - 1);
    if (meta) {
      const step: HumanStep = {};
      if (ops.length) step.ops = [start, log.ops.length];
      if (meta.at !== undefined) step.at = meta.at;
      if (meta.note !== undefined) step.note = meta.note;
      if (meta.actor === "ai")
        log.ai.push({ ...step, model: meta.model ?? "" });
      else log.human.push(step);
    }
    return parse(result);
  } catch (error) {
    throw new OpError(
      index,
      ops[index],
      error instanceof Error ? error.message : "无法执行操作",
    );
  }
}
