import {
  type Design,
  validateOutfit,
  type Wenpu,
} from "@wenaissance/contracts";
import { slots } from "../../../../../packages/garment/src/derive";
import { skirt } from "../../../../../packages/garment/src/pleat";
import {
  restore,
  type Restored,
  type Sample,
  snapshot,
} from "../../../../../packages/garment/src/sample";
import { canEditSlot } from "../../app/design-links";
import { exportDesign, setOutfit, updateWenpu } from "../../app/design-store";
import { loadEngine, makeCollection } from "./engine";
import {
  embeddedFiles,
  matchesSource,
  rasterRefs,
  savedSource,
  type WorkbenchSource,
} from "./sample-source";

export type LocalSample = Sample & { workbench?: WorkbenchSource };

export async function materialize(
  design: Design,
  slot: string,
  signal: AbortSignal,
) {
  if (!canEditSlot(slot) || !Object.hasOwn(design.wenpus, slot))
    throw Error("该设计没有所选纹谱");
  const input = structuredClone(design.wenpus[slot]);
  const analysis = design.source.analysis;
  const allowed = new Set<string>();
  if (analysis) {
    allowed.add(analysis.cell?.image ?? `/files/work/${analysis.id}.png`);
    // 首选带饰可能用基本区域生成纹谱。只接受本次解纹草稿实际引用的对应文件。
    const unit = analysis.wenpu_draft.motifs.unit;
    if (
      analysis.composition === "frieze" &&
      analysis.chosen === 0 &&
      analysis.cell?.image === `/files/cells/${analysis.id}.png` &&
      unit?.kind === "raster" &&
      unit.href === `/files/cells/${analysis.id}-unit.png`
    )
      allowed.add(unit.href);
    for (const m of analysis.motifs ?? []) {
      allowed.add(m.mask);
      allowed.add(m.mask.replace(/-mask\.png$/, "-cover.png"));
    }
  }
  const files: Record<string, string> = Object.create(null);
  const embedded = embeddedFiles(design.preview);
  const names = new Map<string, string>();
  const reserved = new Set(
    [...rasterRefs(input)].map((m) => m.href.replace(/^\.\//, "")),
  );
  let number = 0;
  function localName(url: string) {
    let name = names.get(url);
    if (!name) {
      do {
        name = `analysis-${number++}.png`;
      } while (reserved.has(name));
      names.set(url, name);
    }
    return name;
  }
  const placed = new Set(
    input.layers.flatMap((l) =>
      l.type === "fill" ? [] : l.items.map((i) => i.motif),
    ),
  );
  let remaining = 768 * 1024;
  for (const id of placed) {
    const m = input.motifs[id];
    if (m?.kind !== "raster" || m.href.startsWith("data:image/png;base64,"))
      continue;
    const url = m.href;
    const filename = url.replace(/^\.\//, "");
    if (
      embedded &&
      Object.hasOwn(embedded, filename) &&
      /^[^/\\:]+\.png$/i.test(filename)
    ) {
      const value = Reflect.get(embedded, filename);
      if (typeof value === "string") {
        files[filename] = value;
        continue;
      }
    }
    if (
      !allowed.has(url) ||
      !/^\/files\/(?:(?:cells|work)\/[\w-]+|motifs\/[\w-]+\/[\w-]+)\.png$/.test(
        url,
      )
    )
      throw Error("配图不属于当前解纹结果");
    if (!names.has(url)) {
      if (names.size >= 8 || Math.max(...m.px) > 2048)
        throw Error(
          "最多支持 8 张配图，宽高不超过 2048 像素，请缩小选区重新解纹",
        );
      const r = await fetch(url, {
        mode: "same-origin",
        redirect: "error",
        signal,
      });
      if (!r.ok || r.headers.get("content-type")?.split(";")[0] !== "image/png")
        throw Error("解纹配图失效，请重新解纹");
      const limit = "配图合计超过 768 KiB，请缩小选区重新解纹";
      if (Number(r.headers.get("content-length")) > remaining)
        throw Error(limit);
      const blob = await r.blob();
      remaining -= blob.size;
      if (remaining < 0) throw Error(limit);
      const name = localName(url);
      files[name] = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error("配图读取失败"));
        reader.readAsDataURL(blob);
      });
    }
  }
  // 只下载当前在用的图片。历史操作中的解纹地址也改成本机别名。
  for (const motif of rasterRefs(input))
    if (motif.href.startsWith("/files/")) motif.href = localName(motif.href);
  const paths = Object.fromEntries(
    [...names].map(([url, name]) => [name, url]),
  );
  return { input, files, workbench: { slot, paths } };
}

export async function startSample(
  design: Design,
  slot: string,
  signal: AbortSignal,
): Promise<LocalSample> {
  const { input, files, workbench } = await materialize(design, slot, signal);
  signal.throwIfAborted();
  const collection = await makeCollection(input, 0, files, true);
  return {
    collection,
    workbench,
    params: skirt,
    scarf: false,
    open: 74,
    color: 0,
    repeat: Math.max(
      40,
      Math.min(120, Math.round(collection.tiles.ground.widthMm / 5) * 5),
    ),
    refs: design.source.refs,
    steps: design.steps,
    recognition: design.recognition,
  };
}

// 先写入未使用的一组槽位，最后一次 setOutfit 切换引用。中途存储不足时旧方案仍可读。
export function saveSample(id: string, sample: LocalSample) {
  const design = exportDesign(id);
  const workbench = sample.collection && sample.workbench;
  if (
    workbench &&
    !matchesSource(
      design,
      workbench,
      sample.collection?.origin,
      sample.collection?.attachments,
    )
  )
    throw Error("工作台纹谱已更新，请重新着纹后再生成设计卡。");
  const at = new Date().toISOString();
  const next = snapshot(sample, at, id);
  const prefix = design.outfit?.patterns.main?.startsWith("fitA_")
    ? "fitB_"
    : "fitA_";
  const patterns = Object.fromEntries(
    Object.entries(next.outfit.patterns).map(([role, key]) => [
      role,
      prefix + key,
    ]),
  );
  const outfit = {
    ...next.outfit,
    patterns,
    params: {
      ...next.outfit.params,
      preview: next.preview,
      sampleKeys: Object.keys(next.wenpus),
      workbench: workbench ?? null,
    },
  };
  if (!validateOutfit(outfit)) throw Error("当前方案不符合着纹契约");
  for (const [key, w] of Object.entries(next.wenpus))
    updateWenpu(id, prefix + key, w as Wenpu);
  setOutfit(id, outfit, {
    at,
    actor: "human",
    action: "保存试样",
    model: null,
    note: sample.scarf ? "方巾" : "马面裙",
  });
}

export async function readSample(
  design: Design,
): Promise<Restored & { sample?: LocalSample }> {
  const outfit = design.outfit;
  const prefix = outfit?.patterns.main?.match(/^fit[AB]_/)?.[0];
  if (!outfit || !prefix) return restore(loadEngine, design);
  // null 表示已换成独立纹样。旧记录缺少该字段，仍沿用原设计的署名。
  const detached = outfit.params.workbench === null;
  const steps = detached
    ? design.steps
        .filter((s) => s.actor === "human" && s.action === "保存试样")
        .slice(-1)
    : design.steps;
  // 槽位组会被复用。只读这次保存的键，旧方案没有清单时不猜测原稿归属。
  const keys = outfit.params.sampleKeys;
  const active =
    Array.isArray(keys) && keys.includes("original")
      ? [...slots, "original"]
      : slots;
  if (
    (keys !== undefined &&
      (!Array.isArray(keys) || active.some((key) => !keys.includes(key)))) ||
    active.some((key) => !Object.hasOwn(design.wenpus, prefix + key)) ||
    Object.values(outfit.patterns).some((key) => !key.startsWith(prefix))
  )
    return {
      ok: false,
      reason: "已保存试样的纹谱不完整，请从工作台重新着纹。",
      name: design.name,
      refs: detached ? [] : design.source.refs,
      scope: "record",
      steps,
    };
  const wenpus = Object.fromEntries(
    active.map((key) => [key, design.wenpus[prefix + key]]),
  );
  const patterns = Object.fromEntries(
    Object.entries(outfit.patterns).map(([role, key]) => [
      role,
      key.slice(prefix.length),
    ]),
  );
  const result = await restore(
    loadEngine,
    {
      name: design.name,
      source: detached
        ? { refs: wenpus.original?.sources ?? [] }
        : design.source,
      recognition: detached ? null : design.recognition,
      steps,
      wenpus,
      outfit: { ...outfit, patterns },
      preview: outfit.params.preview,
    },
    "editable",
  );
  if (!result.ok) return result;
  return {
    ...result,
    sample: { ...result.sample, workbench: savedSource(design) },
  };
}
