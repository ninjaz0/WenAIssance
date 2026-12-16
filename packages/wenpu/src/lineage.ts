import { lineageSteps } from "./lineage-steps.ts";
import { pointerKey } from "./parse.ts";
import { groups } from "./symmetry/index.ts";
import type {
  Change,
  Lineage,
  LineageChange,
  LineageGene,
  PatternLayer,
  Source,
  Wenpu,
} from "./types.ts";
import { diff } from "./views.ts";

// 与设计卡的署名口径一致。许可或持有方不同的记录都要保留。
function creditKey(s: Source) {
  return JSON.stringify([s.id, s.title, s.holder, s.license]);
}

function sourcesOf(origin: Wenpu | null, current: Wenpu) {
  const sources = new Map<string, Source>();
  for (const source of [...current.sources, ...(origin?.sources ?? [])]) {
    const key = creditKey(source);
    const saved = sources.get(key);
    if (!saved) sources.set(key, structuredClone(source));
    else if (source.used_for)
      saved.used_for = [
        ...new Set([...(saved.used_for ?? []), ...source.used_for]),
      ];
  }
  return [...sources.values()];
}

function centered(layer: PatternLayer) {
  return (
    !!layer.centered ||
    (layer.type === "wallpaper" && groups[layer.group].centered === "implicit")
  );
}
function cell(layer: PatternLayer, repeat: Wenpu["repeat"]) {
  const [nx, ny] = layer.div ?? [1, 1];
  return { w: repeat.w / nx, h: repeat.h / ny, centered: centered(layer) };
}
function sameLength(a: number, b: number) {
  return Math.abs(a - b) <= 1e-12 * Math.max(a, b);
}
function size({ w, h }: Wenpu["repeat"]) {
  return `${Number(w.toPrecision(6))} × ${Number(h.toPrecision(6))} 毫米`;
}

function inheritedGenes(origin: Wenpu, current: Wenpu, changes: Change[]) {
  const genes: LineageGene[] = [];
  function keep(
    category: LineageGene["category"],
    ids: string[],
    text: string,
  ) {
    if (ids.length) genes.push({ category, ids, text });
  }
  const before = new Map(origin.layers.map((l) => [l.id, l]));
  const groupIds: string[] = [],
    cellIds: string[] = [];
  const names = new Set<string>(),
    cells = new Set<string>();
  for (const layer of current.layers) {
    const old = before.get(layer.id);
    if (layer.type === "fill" || old?.type !== layer.type) continue;
    if (old.group === layer.group) {
      groupIds.push(layer.id);
      names.add(layer.group);
    }
    const a = cell(old, origin.repeat),
      b = cell(layer, current.repeat);
    if (
      sameLength(a.w, b.w) &&
      sameLength(a.h, b.h) &&
      a.centered === b.centered
    ) {
      cellIds.push(layer.id);
      cells.add(`${size(b)}${b.centered ? "带心" : ""}单元`);
    }
  }
  keep(
    "group",
    groupIds,
    names.size <= 3
      ? `${[...names].join("、")} 对称群`
      : `${groupIds.length} 个图层的对称群`,
  );
  keep(
    "cell",
    cellIds,
    cells.size === 1 ? [...cells][0] : `${cellIds.length} 个图层的单元设置`,
  );
  const edited = new Set(
    changes
      .filter((c) => c.path.startsWith("/motifs/"))
      .map((c) => c.path.split("/")[2]),
  );
  const motifs = Object.keys(current.motifs).filter(
    (id) => !edited.has(pointerKey(id)),
  );
  keep("motif", motifs, `${motifs.length} 个母题`);
  const colors = current.palette.filter((c) =>
    origin.palette.some((old) => old.id === c.id && old.hex === c.hex),
  );
  keep(
    "palette",
    colors.map((c) => c.id),
    `${colors.length} 个色值`,
  );
  const credits = new Set(origin.sources.map(creditKey));
  const refs = [
    ...new Set(
      current.sources.filter((s) => credits.has(creditKey(s))).map((s) => s.id),
    ),
  ];
  keep("source", refs, `${refs.length} 条来源`);
  return genes;
}

type Category = LineageChange["category"];
type Edit = [category: Category, action: string, target?: string];

// 先列设计卡最关心的骨式、母题和配色，避免摘要被工艺或来源信息占满。
const order: Category[] = [
  "group",
  "motif",
  "params",
  "palette",
  "cell",
  "repeat",
  "layer",
  "item",
  "craft",
  "source",
];

function groupedChanges(origin: Wenpu, current: Wenpu, changes: Change[]) {
  const layers = new Map(origin.layers.map((l) => [l.id, l]));
  // 以 JSON 指针定位实际对象。按编号对齐过的数组，删除项用旧下标，其余用新下标。
  function classify({ path, kind }: Change): Edit | undefined {
    const [, root, index, field, key, attr] = path.split("/");
    const verb = kind === "add" ? "新增" : kind === "remove" ? "移除" : "修改";
    switch (root) {
      case "repeat":
        return ["repeat", `花回改为 ${size(current.repeat)}`];
      case "craft":
        return ["craft", "调整工艺"];
      case "sources":
        if (index === undefined) return ["source", "调整来源顺序"];
        return ["source", field ? "更新" : verb, index];
      case "palette": {
        if (index === undefined) return ["palette", "调整色卡顺序"];
        if (!field) return ["palette", `${verb}色卡项`, index];
        const color = current.palette[Number(index)];
        const old = origin.palette.find((c) => c.id === color.id);
        if (old?.hex !== color.hex) return ["palette", "换色", index];
        // 配色时常同时清空色名、重置近似标记。写入缺省值不算换色。
        if (field === "name" && (old.name ?? null) === (color.name ?? null))
          return;
        if (field === "approx" && !!old.approx === !!color.approx) return;
        return ["palette", "更新色卡标注", index];
      }
      case "motifs": {
        const id = index.replaceAll("~1", "/").replaceAll("~0", "~");
        const a = origin.motifs[id],
          b = current.motifs[id];
        if (
          field === "params" &&
          a?.kind === "gen" &&
          b?.kind === "gen" &&
          a.gen === b.gen
        )
          return ["params", "调整生成器参数", `${index}/${key}`];
        return ["motif", field ? "更换" : verb, index];
      }
      case "layers": {
        if (index === undefined) return ["layer", "调整图层顺序"];
        if (!field) return ["layer", verb, index];
        const layer = current.layers[Number(index)];
        const old = layers.get(layer.id);
        if (old?.type !== layer.type) return ["layer", "替换", index];
        if (field === "opacity" && (old.opacity ?? 1) === (layer.opacity ?? 1))
          return;
        if (old.type !== "fill" && layer.type !== "fill") {
          if (field === "group") return ["group", "换群", index];
          if (field === "div" || field === "centered") {
            if (field === "centered" && centered(old) === centered(layer))
              return;
            if (
              field === "div" &&
              (old.div ?? [1, 1]).every((n, i) => n === (layer.div?.[i] ?? 1))
            )
              return;
            return ["cell", "调整单元设置", index];
          }
          if (field === "items") {
            const a = old.items[Number(key)],
              b = layer.items[Number(key)];
            if (attr === "rotate" && (a.rotate ?? 0) === (b.rotate ?? 0))
              return;
            if (attr === "mirror" && !!a.mirror === !!b.mirror) return;
            // 实例没有编号，插入或删除会让整列下标移动，按受影响的图层统计。
            return ["item", "调整实例", index];
          }
        }
        return ["layer", "调整", index];
      }
    }
  }

  type Bucket = {
    actions: Map<string, Set<string | undefined>>;
    changes: Change[];
  };
  const buckets = new Map<Category, Bucket>();
  for (const change of changes) {
    const edit = classify(change);
    if (!edit) continue;
    const [category, action, target] = edit;
    const bucket: Bucket = buckets.get(category) ?? {
      actions: new Map(),
      changes: [],
    };
    const targets = bucket.actions.get(action) ?? new Set();
    targets.add(target);
    bucket.actions.set(action, targets);
    bucket.changes.push(change);
    buckets.set(category, bucket);
  }
  const result: LineageChange[] = [];
  for (const category of order) {
    const bucket = buckets.get(category);
    if (!bucket) continue;
    const { actions, changes } = bucket;
    let count = 0;
    const phrases = [];
    for (const [action, targets] of actions) {
      count += targets.size;
      if (targets.has(undefined)) phrases.push(action);
      else if (category === "layer")
        phrases.push(`${action} ${targets.size} 个图层`);
      else if (category === "motif")
        phrases.push(`${action} ${targets.size} 个母题`);
      else if (category === "item")
        phrases.push(`调整 ${targets.size} 个图层的实例`);
      else if (category === "source")
        phrases.push(`${action} ${targets.size} 条来源`);
      else phrases.push(`${action} ${targets.size} 处`);
    }
    let text = phrases.join("、");
    if (category === "group" && count === 1)
      text += `（${changes[0].before} → ${changes[0].after}）`;
    result.push({ category, count, text, changes });
  }
  return result;
}

function summary(
  origin: Wenpu | null,
  current: Wenpu,
  inherited: LineageGene[],
  changed: LineageChange[],
) {
  const sentences: string[] = [];
  if (origin) {
    const genes = inherited.map((g) => g.text).join("、");
    const title = origin.name || origin.id;
    sentences.push(
      genes
        ? `沿用「${title}」的 ${genes}`
        : `与「${title}」相比，未发现相同的群、单元、母题、色值或署名`,
    );
    const edits = changed.slice(0, 4).map((c) => c.text);
    if (changed.length > edits.length)
      edits.push(`另有 ${changed.length - edits.length} 类改动`);
    sentences.push(edits.join("，") || "纹谱内容未改动");
  } else {
    sentences.push("未提供原谱，无法比较继承与改动");
    const ids = [...new Set(current.sources.map((s) => s.id))];
    if (ids.length)
      sentences.push(
        `已登记来源 ${ids.slice(0, 3).join("、")}${ids.length > 3 ? ` 等 ${ids.length} 项` : ""}`,
      );
    sentences.push(
      `当前纹谱有 ${current.layers.length} 个图层、${Object.keys(current.motifs).length} 个母题和 ${current.palette.length} 个色卡项`,
    );
  }
  const { ai, human } = current.provenance;
  const actors = [];
  if (ai.length) actors.push(`AI 辅助 ${ai.length} 步`);
  if (human.length) actors.push(`人工编辑 ${human.length} 步`);
  if (actors.length)
    sentences.push(`已记录${ai.length ? " " : ""}${actors.join("、")}`);
  return `${sentences.join("。")}。`;
}

export function lineage(origin: Wenpu | null, current: Wenpu): Lineage {
  const changes = origin ? diff(origin, current) : [];
  const inherited = origin ? inheritedGenes(origin, current, changes) : [];
  const changed = origin ? groupedChanges(origin, current, changes) : [];
  const steps = lineageSteps(current.provenance);
  return {
    inherited,
    changed,
    steps,
    sources: sourcesOf(origin, current),
    summaryText: summary(origin, current, inherited, changed),
  };
}
