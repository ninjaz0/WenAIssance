import { afterEach, it, expect, vi } from "vitest";
import {
  type Design,
  validateDesign,
  validateRecognition,
} from "@wenaissance/contracts";
import demo from "../../../../../contracts/fixtures/design/demo.json";
import analysis from "../../../../../contracts/fixtures/analysis/met-69767.json";
import near from "../../../../../contracts/fixtures/recognition/near-references.json";
import recognized from "../../../../../contracts/fixtures/recognition/met-69767.json";
import { matching } from "../../../../../packages/garment/src/layout";
import { restore, snapshot } from "../../../../../packages/garment/src/sample";
import {
  createDesign,
  exportDesign,
  setRecognition,
} from "../../app/design-store";
import { materialize, startSample, readSample, saveSample } from "./design";
import { loadEngine, makeCollection } from "./engine";
afterEach(() => vi.unstubAllGlobals());

function create() {
  vi.stubGlobal("localStorage", { setItem: vi.fn() });
  return createDesign({ main: exportDesign("demo").wenpus.main });
}

async function reopen(id: string) {
  const restored = await readSample(exportDesign(id));
  if (!restored.ok) throw Error(restored.reason);
  return restored.sample;
}

const at = "2026-12-19T07:00:00Z";
it("第三次制卡复用槽位，内置方案不带回首版原稿", async () => {
  const d = create();
  const sample = await startSample(d, "main", new AbortController().signal);
  saveSample(d.id, sample);
  const first = await reopen(d.id);
  expect(snapshot(first, at, d.id).wenpus.original).toEqual(d.wenpus.main);
  saveSample(d.id, { ...first, collection: undefined });
  const second = await reopen(d.id);
  saveSample(d.id, second);
  const third = await reopen(d.id);
  for (const card of [second, third]) {
    const shared = snapshot(card, at, d.id);
    expect(Object.keys(shared.wenpus).sort()).toEqual([
      "border",
      "ground",
      "inner",
      "main",
    ]);
    expect(validateDesign(shared)).toBe(true);
  }
  expect(exportDesign(d.id).wenpus.main).toEqual(d.wenpus.main);
});

it("继续编辑未指派的里纹，再一键配套仍使用原颜色和原图案", async () => {
  const d = create();
  const sample = await startSample(d, "main", new AbortController().signal);
  const collection = await makeCollection(d.wenpus.main, 1);
  expect(collection.records.inner).not.toEqual(collection.records.main);
  saveSample(d.id, {
    ...sample,
    collection,
    color: 1,
    mapping: { ...matching, inner: "ground" },
  });
  const continued = await reopen(d.id);
  expect(continued.mapping?.inner).toBe("ground");
  const shared = snapshot(continued, at, d.id);
  expect(shared.wenpus.inner).toEqual(collection.records.inner);
  saveSample(d.id, { ...continued, mapping: matching });
  const saved = exportDesign(d.id);
  expect(saved.wenpus[saved.outfit?.patterns.inner ?? ""]).toEqual(
    collection.records.inner,
  );
  expect((await reopen(d.id)).collection?.records.inner).toEqual(
    collection.records.inner,
  );
});

it.each([near, recognized])(
  "本机和只读分享保留识纹模型和表外状态，不带原图或模型原文 $id",
  async (fixture) => {
    const d = create();
    const privateValue = "PRIVATE-EXTRA";
    const record = {
      ...fixture,
      image: { id: "img_private" },
      rationale: privateValue,
      warnings: [privateValue],
      extra: privateValue,
      motifs: fixture.motifs.map((m) => ({ ...m, extra: privateValue })),
      model: { ...fixture.model, extra: privateValue },
    };
    if (!validateRecognition(record)) throw Error("识纹示例无效");
    setRecognition(d.id, record);
    const sample = await startSample(
      exportDesign(d.id),
      "main",
      new AbortController().signal,
    );
    saveSample(d.id, sample);
    const local = await reopen(d.id);
    const shared = snapshot(local, at, d.id);
    expect(validateDesign(shared)).toBe(true);
    expect(shared.source.image).toBeNull();
    expect(shared.source.analysis).toBeNull();
    expect(shared.recognition).toMatchObject({
      model: fixture.model,
      out_of_taxonomy: fixture.out_of_taxonomy,
      motifs: fixture.motifs,
      similar: [],
      kb_cards: [],
    });
    expect(shared.recognition).not.toHaveProperty("image");
    expect(JSON.stringify(shared)).not.toContain(privateValue);
    const remote = await restore(loadEngine, shared);
    if (!remote.ok) throw Error(remote.reason);
    for (const card of [local, remote.sample]) {
      expect(card.recognition).toEqual(shared.recognition);
      expect(card.steps?.filter((s) => s.action === "识纹")).toMatchObject([
        { model: fixture.model.name, actor: "ai", at: fixture.model.at },
      ]);
    }
    expect(exportDesign(d.id).recognition).toEqual(record);
  },
);

it("试穿读取主纹谱，保存并回读同一设计，保留原稿和上一步", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  const source = demo as unknown as Design;
  const d = createDesign({
    main: source.wenpus.main,
    source: source.source,
    steps: source.steps,
  });
  const sample = await startSample(d, "main", new AbortController().signal);
  expect(sample.collection?.records.main).toEqual(d.wenpus.main);
  saveSample(d.id, { ...sample, open: 42 });
  const saved = exportDesign(d.id);
  expect(saved.wenpus.main).toEqual(d.wenpus.main);
  expect(saved.source).toEqual(d.source);
  expect(saved.steps.slice(0, -1)).toEqual(d.steps);
  expect(saved.steps.at(-1)?.action).toBe("保存试样");
  expect(saved.outfit?.template).toBe("mamian");
  const restored = await readSample(JSON.parse([...storage.values()][0]));
  expect(restored.ok && restored.sample.open).toBe(42);
});
it("仅内嵌当前解纹的同源 PNG，外站链接不请求", async () => {
  const d = structuredClone({
    ...demo,
    source: { ...demo.source, analysis },
    wenpus: { main: analysis.wenpu_draft },
  }) as unknown as Design;
  const a = d.source.analysis;
  const m = Object.values(d.wenpus.main.motifs).find(
    (m) => m.kind === "raster",
  );
  if (!a?.cell || m?.kind !== "raster") throw Error();
  const fetch = vi.fn(
    async () =>
      new Response("png", { headers: { "content-type": "image/png" } }),
  );
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:image/png;base64,cG5n";
      onload?: () => void;
      readAsDataURL() {
        this.onload?.();
      }
    },
  );
  const signal = new AbortController().signal;
  a.cell.image = m.href = "/files/cells/an_sample.png";
  const result = await materialize(d, "main", signal);
  expect(fetch).toHaveBeenCalledWith(m.href, {
    signal,
    mode: "same-origin",
    redirect: "error",
  });
  expect(result.files["analysis-0.png"]).toBe("data:image/png;base64,cG5n");
  expect(m.href).toBe("/files/cells/an_sample.png");
  for (const path of [
    "https://example.com/x.png",
    "/files/cells/../x.png",
    "/files/uploads/a.png",
  ]) {
    m.href = a.cell.image = path;
    await expect(materialize(d, "main", signal)).rejects.toThrow();
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});
