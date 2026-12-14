import { pointerKey } from "./parse.ts";
import type { Change, Layer, Wenpu } from "./types.ts";
import { groups } from "./symmetry/index.ts";

const labels: Record<string, string> = {
  w: "宽度",
  h: "高度",
  process: "工艺",
  screen_mm: "圆网周长",
  dpi: "分辨率",
  max_colors: "色数上限",
  min_line_mm: "最小线宽",
  group: "对称群",
  opacity: "透明度",
  div: "等分",
  color: "底色",
  hex: "色值",
  name: "名称",
  at: "位置",
  size: "宽度",
  mirror: "镜像",
  rotate: "旋转角",
  items: "实例",
  params: "参数",
  fills: "用色",
  parent: "父谱",
  ops: "操作记录",
  human: "人工步骤",
  ai: "AI 步骤",
};
function dictionary(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object";
}
function summary(v: unknown) {
  if (Array.isArray(v)) return `${v.length} 条`;
  if (dictionary(v)) return String(v.id ?? v.kind ?? "定义");
  return String(v ?? "无");
}
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!dictionary(a) || !dictionary(b) || Array.isArray(a) !== Array.isArray(b))
    return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  );
}

export function diff(a: Wenpu, b: Wenpu): Change[] {
  const changes: Change[] = [];
  function compare(
    before: unknown,
    after: unknown,
    path: string,
    name: string,
    compact = false,
  ) {
    if (same(before, after)) return;
    if (
      !compact &&
      dictionary(before) &&
      dictionary(after) &&
      Array.isArray(before) === Array.isArray(after)
    ) {
      for (const key of new Set([
        ...Object.keys(before),
        ...Object.keys(after),
      ])) {
        const label = Array.isArray(before)
          ? `第 ${Number(key) + 1} 项`
          : Object.hasOwn(labels, key)
            ? labels[key]
            : key;
        compare(
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined,
          `${path}/${pointerKey(key)}`,
          `${name} · ${label}`,
        );
      }
    } else if (before === undefined)
      changes.push({
        kind: "add",
        path,
        after,
        text: `新增${name}（${summary(after)}）`,
      });
    else if (after === undefined)
      changes.push({
        kind: "remove",
        path,
        before,
        text: `移除${name}（${summary(before)}）`,
      });
    else {
      const text =
        compact &&
        Array.isArray(before) &&
        Array.isArray(after) &&
        before.length === after.length
          ? `修改了${name}，共 ${before.length} 条`
          : `${name}从 ${summary(before)} 改为 ${summary(after)}`;
      changes.push({ kind: "change", path, before, after, text });
    }
  }
  compare(a.repeat, b.repeat, "/repeat", "花回");
  compare(a.craft, b.craft, "/craft", "工艺目标");
  compare(a.motifs, b.motifs, "/motifs", "母题");
  for (const [key, label] of [
    ["sources", "来源"],
    ["palette", "色卡"],
    ["layers", "图层"],
  ] as const) {
    const old = a[key],
      next = b[key];
    const ids = new Map(old.map((v, i) => [v.id, i]));
    const positions = new Map(next.map((v, i) => [v.id, i]));
    if (ids.size !== old.length || positions.size !== next.length) {
      compare(old, next, `/${key}`, label);
      continue;
    }
    old.forEach((v, i) => {
      if (!positions.has(v.id))
        compare(v, undefined, `/${key}/${i}`, `${label}「${v.id}」`);
    });
    let last = -1,
      moved = false;
    next.forEach((v, i) => {
      const j = ids.get(v.id);
      if (j !== undefined) {
        if (j < last) moved = true;
        last = j;
      }
      compare(
        j === undefined ? undefined : old[j],
        v,
        `/${key}/${i}`,
        `${label}「${v.id}」`,
      );
    });
    if (moved)
      changes.push({
        kind: "change",
        path: `/${key}`,
        before: old,
        after: next,
        text: `调整了${label}顺序`,
      });
  }
  for (const key of ["parent", "ops", "ai", "human"] as const)
    compare(
      a.provenance[key],
      b.provenance[key],
      `/provenance/${key}`,
      labels[key],
      true,
    );
  return changes;
}

const layerNames: Record<Layer["type"], string> = {
  fill: "底色",
  wallpaper: "四方连续",
  frieze: "带饰",
  rosette: "团花",
};
export function toText(w: Wenpu): string {
  const { repeat, provenance: p } = w;
  const lines = [
    `《${w.name}》 · ${w.id} · 纹谱 ${w.version}`,
    `花回  ${repeat.w} × ${repeat.h} 毫米`,
  ];
  for (const s of w.sources)
    lines.push(
      `来源  ${s.title}（${s.id}）  ${s.license ?? "许可待补"}  ${s.url ?? ""}`.trimEnd(),
    );
  lines.push(
    `色卡  ${w.palette.map((c) => `${c.id} ${c.hex}${c.name ? `（${c.approx ? "近似" : ""}${c.name}）` : ""}`).join(" · ")}`,
  );
  for (const [id, m] of Object.entries(w.motifs)) {
    const detail =
      m.kind === "path"
        ? `矢量，${m.paths.length} 条路径，${m.paths.map((p) => p.fill).join("、")}`
        : m.kind === "raster"
          ? `位图，${m.px.join(" × ")} 像素`
          : `生成器 ${m.gen} ${JSON.stringify(m.params)}，${m.fills.join("、")}`;
    lines.push(`母题  ${id} · ${detail}`);
  }
  lines.push("图层（从底到顶）");
  w.layers.forEach((layer, i) => {
    const title = `  ${i + 1}. ${layer.id} · ${layerNames[layer.type]} · 不透明度 ${Math.round((layer.opacity ?? 1) * 100)}%`;
    if (layer.type === "fill") {
      lines.push(`${title} · ${layer.color}`);
      return;
    }
    const centered =
      layer.centered ||
      (layer.type === "wallpaper" &&
        groups[layer.group].centered === "implicit");
    lines.push(
      `${title} · ${layer.group} · ${(layer.div ?? [1, 1]).join(" × ")} 等分${centered ? " · 带心" : ""}`,
    );
    for (const item of layer.items)
      lines.push(
        `     ${item.motif}  中心 (${item.at.join(", ")})  宽 ${item.size} 毫米${item.mirror ? "  左右镜像" : ""}  旋转 ${item.rotate ?? 0}°${item.fills ? `  用色 ${item.fills.join("、")}` : ""}`,
      );
  });
  if (w.craft)
    lines.push(
      `工艺  ${Object.entries(w.craft)
        .filter(([k]) => Object.hasOwn(labels, k))
        .map(([k, v]) => `${labels[k]} ${v}`)
        .join(" · ")}`,
    );
  lines.push(
    `溯源  父谱 ${p.parent ?? "无"} · ${p.ops.length} 条操作 · AI ${p.ai.length} 步 · 人工 ${p.human.length} 步`,
  );
  for (const step of [...p.ai, ...p.human])
    lines.push(
      `  ${step.model ? `AI 生成（${step.model}）` : "人工"} ${step.ops ? `[${step.ops.join(", ")})` : ""} ${step.note ?? ""}`.trimEnd(),
    );
  return lines.join("\n");
}
