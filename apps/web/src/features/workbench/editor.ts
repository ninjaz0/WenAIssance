import type { Layer, Op, Step, Wenpu } from "@wenaissance/contracts";
import { applyOps, symmetry } from "../../../../../packages/wenpu/src/index";
import { updateWenpu } from "../../app/design-store";
import { guard } from "./complexity";

export type Pattern = Exclude<Layer, { type: "fill" }>;
export type Edit = (operation: Op) => void;
export type History = { past: Wenpu[]; future: Wenpu[] };
export type Command = Op | "undo" | "redo";

// 只在落盘成功后推进历史。AI 候选已由 runAgent 应用操作并记录溯源，不能重放。
export function recordEdit(
  id: string,
  slot: string,
  current: Wenpu,
  history: History,
  next: Wenpu,
  step?: Step,
): History {
  guard(next, current);
  updateWenpu(id, slot, next, step);
  return { past: [...history.past.slice(-49), current], future: [] };
}

export function commit(
  id: string,
  slot: string,
  current: Wenpu,
  history: History,
  command: Command,
): History {
  const { past, future } = history;
  if (typeof command === "object") {
    const next = applyOps(current, [command], {
      actor: "human",
      at: new Date().toISOString(),
    });
    return recordEdit(id, slot, current, history, next);
  }
  const next = command === "undo" ? past.at(-1) : future.at(-1);
  if (!next) return history;
  updateWenpu(id, slot, next);
  if (command === "undo")
    return { past: past.slice(0, -1), future: [...future, current] };
  return {
    past: [...past.slice(-49), current],
    future: future.slice(0, -1),
  };
}

export const layerNames = {
  fill: "底色",
  wallpaper: "四方连续",
  frieze: "二方连续",
  rosette: "团花",
};
export const generatorNames: Record<string, string> = {
  meander: "回纹",
  rosette: "团花",
  wan: "卍字不到头",
  tortoise: "龟背",
  ruyi_cloud: "如意云头",
};

// 和 S001 使用同一份群表及 0.1% 单元比例容差。
export function incompatible(
  repeat: Wenpu["repeat"],
  layer: Pattern,
  group: string,
) {
  const [nx, ny] = layer.div ?? [1, 1];
  if (layer.type === "frieze" && layer.centered && ny % 2)
    return "带心需要偶数行";
  if (layer.type !== "wallpaper") return;
  const { centered, ratio } =
    symmetry.groups[group as keyof typeof symmetry.groups];
  if (centered === "forbidden" && layer.centered) return "请先关闭带心";
  if (!ratio) return;
  const target = (repeat.w * ratio) / nx;
  if (Math.abs(repeat.h / ny - target) > target * (0.001 + Number.EPSILON))
    return ratio === 1 ? "需要正方形单元" : "单元高须为宽的 √3 倍";
}

export function newLayer(
  w: Wenpu,
  type: Layer["type"],
): Extract<Op, { op: "add_layer" }> {
  let index = 1;
  while (w.layers.some((layer) => layer.id === `${type}-${index}`)) index++;
  const id = `${type}-${index}`;
  if (type === "fill")
    return {
      op: "add_layer",
      index: 0,
      def: { type, id, color: w.palette[0].id },
    };
  const motif = Object.keys(w.motifs)[0];
  const items: Pattern["items"] =
    motif === undefined
      ? []
      : [
          {
            motif,
            at: [0.5, 0.2],
            size: Math.min(w.repeat.w, w.repeat.h) / 6,
          },
        ];
  if (type === "rosette")
    return { op: "add_layer", def: { type, id, group: "C6", items } };
  return { op: "add_layer", def: { type, id, group: "p1", items } };
}

export function locate(w: Wenpu, path?: string | null) {
  const parts =
    path
      ?.split("/")
      .map((key) => key.replaceAll("~1", "/").replaceAll("~0", "~")) ?? [];
  if (parts[1] === "layers" && parts[2]) {
    return {
      layer: Number(parts[2]),
      item: parts[3] === "items" && parts[4] ? Number(parts[4]) : undefined,
    };
  }
  if (parts[1] === "motifs") {
    for (const [index, layer] of w.layers.entries()) {
      if (layer.type === "fill") continue;
      const item = layer.items.findIndex((it) => it.motif === parts[2]);
      if (item >= 0) return { layer: index, item };
    }
  }
  if (parts[1] === "repeat" || parts[1] === "layers") return {};
}
export type Location = ReturnType<typeof locate>;
