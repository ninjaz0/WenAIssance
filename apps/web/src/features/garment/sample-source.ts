import type { Design, Wenpu } from "@wenaissance/contracts";
import { canEditSlot, tryOnPath } from "../../app/design-links";

// 只随本机试样保存。把生成的 PNG 文件名映射回解纹地址，避免误判为改稿。
export type WorkbenchSource = { slot: string; paths: Record<string, string> };

export function embeddedFiles(preview: unknown) {
  if (!preview || typeof preview !== "object" || !("attachments" in preview))
    return;
  const files = preview.attachments;
  if (files && typeof files === "object") return files;
}

// 点选母题时，位图地址也出现在操作历史里。保存和核对时要同步替换。
export function* rasterRefs(w: Wenpu) {
  for (const m of Object.values(w.motifs)) if (m.kind === "raster") yield m;
  for (const op of w.provenance.ops)
    if (op.op === "replace_motif" && op.def.kind === "raster") yield op.def;
}

export function savedSource(design: Design): WorkbenchSource | undefined {
  const params = design.outfit?.params;
  const source = params?.workbench;
  if (
    source &&
    typeof source === "object" &&
    "slot" in source &&
    typeof source.slot === "string" &&
    canEditSlot(source.slot) &&
    "paths" in source &&
    source.paths &&
    typeof source.paths === "object" &&
    Object.values(source.paths).every((value) => typeof value === "string")
  )
    return { slot: source.slot, paths: source.paths as Record<string, string> };
  // 新版内置方案和独立导入明确写 null。旧记录只认本次保存清单中的原稿。
  if (
    source !== undefined ||
    !Array.isArray(params?.sampleKeys) ||
    !params.sampleKeys.includes("original")
  )
    return;
  const prefix = design.outfit?.patterns.main?.match(/^fit[AB]_/)?.[0];
  if (!prefix) return;
  const saved = design.wenpus[`${prefix}original`];
  const slot = Object.keys(design.wenpus).find(
    (key) =>
      canEditSlot(key) &&
      JSON.stringify(design.wenpus[key]) === JSON.stringify(saved),
  );
  return { slot: slot ?? "main", paths: {} };
}

export function matchesSource(
  design: Design,
  source: WorkbenchSource,
  original: Wenpu | undefined,
  attachments: object | undefined,
) {
  if (
    !original ||
    !canEditSlot(source.slot) ||
    !Object.hasOwn(design.wenpus, source.slot)
  )
    return false;
  // 工作台导入的同名附件也可能被替换。解纹地址转换出的附件单独按 paths 核对。
  const current = embeddedFiles(design.preview);
  for (const [name, value] of Object.entries(attachments ?? {})) {
    if (Object.hasOwn(source.paths, name)) continue;
    if (
      !current ||
      !Object.hasOwn(current, name) ||
      Reflect.get(current, name) !== value
    )
      return false;
  }
  const saved = structuredClone(original);
  for (const motif of rasterRefs(saved)) {
    if (Object.hasOwn(source.paths, motif.href))
      motif.href = source.paths[motif.href];
  }
  return JSON.stringify(saved) === JSON.stringify(design.wenpus[source.slot]);
}

/** 仅在原稿变化或无法确认当前方案来源时，给出重新着纹入口。 */
export function reapplyUrl(design: Design): string | undefined {
  const source = savedSource(design);
  if (!source) return;
  const prefix = design.outfit?.patterns.main?.match(/^fit[AB]_/)?.[0];
  const keys = design.outfit?.params.sampleKeys;
  if (
    prefix &&
    Array.isArray(keys) &&
    keys.includes("original") &&
    matchesSource(
      design,
      source,
      design.wenpus[`${prefix}original`],
      embeddedFiles(design.outfit?.params.preview),
    )
  )
    return;
  return tryOnPath(
    design.id,
    Object.hasOwn(design.wenpus, source.slot) ? source.slot : "main",
  );
}
