import { generators } from "../generators/index.ts";
import { pointerKey } from "../parse.ts";
import type { CheckContext, Wenpu, Diagnostic } from "../types.ts";

export type Report = (
  rule: string,
  level: Diagnostic["level"],
  path: string,
  message: string,
  suggest?: unknown,
) => void;
export function references(w: Wenpu, ctx: CheckContext, report: Report) {
  function ids(list: { id: string }[], name: string) {
    const seen = new Set<string>();
    list.forEach(({ id }, i) => {
      if (seen.has(id))
        report(
          "S002",
          "error",
          `/${name}/${i}/id`,
          `编号「${id}」重复，请改用唯一编号`,
        );
      seen.add(id);
    });
    return seen;
  }
  function reference(
    allowed: Set<string>,
    id: string,
    path: string,
    label: string,
  ) {
    if (!allowed.has(id))
      report("S002", "error", path, `找不到${label}「${id}」`, [...allowed]);
  }
  const colors = ids(w.palette, "palette"),
    sources = ids(w.sources, "sources"),
    layers = ids(w.layers, "layers");
  const motifs = new Set(Object.keys(w.motifs));
  const color = (id: string, path: string) =>
    reference(colors, id, path, "颜色");
  for (const id of Object.keys(ctx.boundEdges ?? {}))
    reference(layers, id, "/layers", "绑定边的图层");
  for (const [id, m] of Object.entries(w.motifs)) {
    const path = `/motifs/${pointerKey(id)}`;
    if (m.source !== undefined)
      reference(sources, m.source, `${path}/source`, "来源");
    if (m.kind === "gen") {
      reference(new Set(generators.keys()), m.gen, `${path}/gen`, "生成器");
      m.fills.forEach((fill, i) => void color(fill, `${path}/fills/${i}`));
    } else if (m.kind === "path") {
      m.paths.forEach((p, i) => void color(p.fill, `${path}/paths/${i}/fill`));
    }
    if (m.kb !== undefined) {
      const entry = ctx.kb?.find(
        (e) =>
          e.id === m.kb &&
          e.verified?.status === "verified" &&
          e.usage_hint?.trim() &&
          e.citations?.some((c) => c.trim()),
      );
      if (entry)
        report("K003", "hint", `${path}/kb`, `使用提示：${entry.usage_hint}`, {
          usage_hint: entry.usage_hint,
          citations: entry.citations,
        });
    }
  }
  w.layers.forEach((layer, i) => {
    const path = `/layers/${i}`;
    if (layer.type === "fill") color(layer.color, `${path}/color`);
    else
      layer.items.forEach((item, j) => {
        const base = `${path}/items/${j}`;
        reference(motifs, item.motif, `${base}/motif`, "母题");
        item.fills?.forEach(
          (fill, k) => void color(fill, `${base}/fills/${k}`),
        );
      });
  });
  w.sources.forEach((source, i) => {
    const license = source.license?.trim();
    const path = `/sources/${i}`;
    if (!license)
      report("K001", "error", `${path}/license`, "请补充来源的许可信息");
    else if (license !== "own" && license !== "CC0")
      report(
        "K002",
        "warning",
        `${path}/license`,
        `请人工确认许可「${license}」是否允许本次用途`,
      );
    if (license !== "own" && !source.url?.trim())
      report("K001", "error", `${path}/url`, "请补充非自有来源的链接");
  });
}

export function provenance(log: Wenpu["provenance"], report: Report) {
  const covered = new Uint8Array(log.ops.length);
  for (const actor of ["ai", "human"] as const) {
    log[actor].forEach(({ ops }, i) => {
      if (!ops) return;
      const [start, end] = ops;
      const path = `/provenance/${actor}/${i}/ops`;
      if (start >= end || start < 0 || end > covered.length) {
        report(
          "K004",
          "error",
          path,
          `操作区间 [${start}, ${end}) 为空、倒置或越界，日志共 ${covered.length} 条`,
        );
        return;
      }
      let conflict = -1;
      for (let k = start; k < end; k++) {
        if (covered[k] && conflict === -1) conflict = k;
        covered[k] = 1;
      }
      if (conflict >= 0)
        report("K004", "error", path, `操作下标 ${conflict} 已在其他步骤登记`);
    });
  }
  covered.forEach((value, i) => {
    if (!value)
      report(
        "K004",
        "error",
        `/provenance/ops/${i}`,
        `操作下标 ${i} 未登记到任何步骤`,
      );
  });
}
