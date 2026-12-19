import {
  type Design,
  validateOutfit,
  type Wenpu,
} from "@wenaissance/contracts";
import { slots } from "../../../../../packages/garment/src/derive";
import { skirt } from "../../../../../packages/garment/src/pleat";
import {
  restore,
  type Sample,
  snapshot,
} from "../../../../../packages/garment/src/sample";
import { exportDesign, setOutfit, updateWenpu } from "../../app/design-store";
import { loadEngine, makeCollection } from "./engine";

export async function materialize(
  design: Design,
  slot: string,
  signal: AbortSignal,
) {
  if (!Object.hasOwn(design.wenpus, slot)) throw Error("该设计没有所选纹谱");
  const input = structuredClone(design.wenpus[slot]);
  const analysis = design.source.analysis;
  const allowed = new Set<string>();
  if (analysis) {
    allowed.add(analysis.cell?.image ?? `/files/work/${analysis.id}.png`);
    for (const m of analysis.motifs ?? []) {
      allowed.add(m.mask);
      allowed.add(m.mask.replace(/-mask\.png$/, "-cover.png"));
    }
  }
  const files: Record<string, string> = Object.create(null);
  const preview = design.preview;
  const embedded =
    preview && typeof preview === "object" && "attachments" in preview
      ? preview.attachments
      : undefined;
  const names = new Map<string, string>();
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
      typeof embedded === "object" &&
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
    let name = names.get(url);
    if (!name) {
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
      name = `analysis-${names.size}.png`;
      names.set(url, name);
      files[name] = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error("配图读取失败"));
        reader.readAsDataURL(blob);
      });
    }
    m.href = name;
  }
  return { input, files };
}

export async function startSample(
  design: Design,
  slot: string,
  signal: AbortSignal,
): Promise<Sample> {
  const { input, files } = await materialize(design, slot, signal);
  signal.throwIfAborted();
  const collection = await makeCollection(input, 0, files, true);
  return {
    collection,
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
export function saveSample(id: string, sample: Sample) {
  const design = exportDesign(id);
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

export function readSample(design: Design) {
  const outfit = design.outfit;
  const prefix = outfit?.patterns.main?.match(/^fit[AB]_/)?.[0];
  if (!outfit || !prefix) return restore(loadEngine, design);
  // 槽位组会被复用。只读这次保存的键，旧方案没有清单时不猜测原稿归属。
  const keys = outfit.params.sampleKeys;
  const active =
    Array.isArray(keys) && keys.includes("original")
      ? [...slots, "original"]
      : slots;
  const wenpus = Object.fromEntries(
    active.map((key) => [key, design.wenpus[prefix + key]]),
  );
  const patterns = Object.fromEntries(
    Object.entries(outfit.patterns).map(([role, key]) => [
      role,
      key.slice(prefix.length),
    ]),
  );
  return restore(
    loadEngine,
    {
      ...design,
      wenpus,
      outfit: { ...outfit, patterns },
      preview: outfit.params.preview,
    },
    "editable",
  );
}
