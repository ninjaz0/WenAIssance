import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, it, expect, vi } from "vitest";
import {
  type Design,
  validateAnalysis,
  validateDesign,
  validateRecognition,
} from "@wenaissance/contracts";
import demo from "../../../../../contracts/fixtures/design/demo.json";
import analysis from "../../../../../contracts/fixtures/analysis/met-69767.json";
import near from "../../../../../contracts/fixtures/recognition/near-references.json";
import recognized from "../../../../../contracts/fixtures/recognition/met-69767.json";
import { matching } from "../../../../../packages/garment/src/layout";
import { restore, snapshot } from "../../../../../packages/garment/src/sample";
import { applyOps } from "../../../../../packages/wenpu/src/index";
import {
  createDesign,
  exportDesign,
  setRecognition,
  updateWenpu,
} from "../../app/design-store";
import { withMotifs } from "../analyze/motifs";
import { materialize, startSample, readSample, saveSample } from "./design";
import { loadEngine, makeCollection } from "./engine";
import { reapplyUrl } from "./sample-source";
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
  updateWenpu(d.id, "main", { ...d.wenpus.main, name: "工作台另改" });
  expect(reapplyUrl(exportDesign(d.id))).toBeUndefined();
});

it.each(["main", "border"])(
  "检测工作台 %s 原稿变化，重新着纹后恢复，分享中不含绑定信息",
  async (slot) => {
    const d = create();
    const original = d.wenpus.main;
    if (slot === "border") updateWenpu(d.id, slot, original);
    const edited = applyOps(
      original,
      [{ op: "set_color", color: "ink", hex: "#A33824" }],
      { actor: "human" },
    );
    const sample = await startSample(
      exportDesign(d.id),
      slot,
      new AbortController().signal,
    );
    saveSample(d.id, sample);
    const again = await reopen(d.id);
    saveSample(d.id, { ...again, open: 29 });
    updateWenpu(d.id, slot === "main" ? "border" : "main", edited);
    expect(reapplyUrl(exportDesign(d.id))).toBeUndefined();
    updateWenpu(d.id, slot, edited);
    expect(reapplyUrl(exportDesign(d.id))).toBe(
      `/garment/${d.id}?from=workbench&slot=${slot}`,
    );
    expect(() => saveSample(d.id, again)).toThrow("重新着纹");
    const fresh = await startSample(
      exportDesign(d.id),
      slot,
      new AbortController().signal,
    );
    saveSample(d.id, fresh);
    expect(reapplyUrl(exportDesign(d.id))).toBeUndefined();
    const card = snapshot(await reopen(d.id), at, d.id);
    expect(card.wenpus.original).toEqual(edited);
    expect(card.outfit.params).not.toHaveProperty("workbench");
    await expect(
      startSample(
        exportDesign(d.id),
        "fitA_main",
        new AbortController().signal,
      ),
    ).rejects.toThrow("没有所选纹谱");
  },
);

it("兼容旧试样并拒绝残缺清单，防止混入轮换槽的旧纹谱", async () => {
  const d = create();
  saveSample(d.id, await startSample(d, "main", new AbortController().signal));
  const old = exportDesign(d.id);
  const params = old.outfit?.params;
  if (!params) throw Error();
  delete params.workbench;
  expect(reapplyUrl(old)).toBeUndefined();
  old.wenpus.main = { ...old.wenpus.main, name: "已改稿" };
  expect(reapplyUrl(old)).toContain("slot=main");
  params.sampleKeys = ["main", "ground", "border", "original"];
  expect(await readSample(old)).toMatchObject({
    ok: false,
    reason: expect.stringContaining("不完整"),
  });
  delete params.sampleKeys;
  expect((await readSample(old)).ok).toBe(true);
  delete old.wenpus.fitA_inner;
  expect((await readSample(old)).ok).toBe(false);
});

it.each([2, 6])(
  "第二版第 %d 次写入失败时前一份设计仍能从持久存储恢复",
  async (failAt) => {
    const d = create();
    const sample = await startSample(d, "main", new AbortController().signal);
    saveSample(d.id, sample);
    const first = exportDesign(d.id);
    let saved = first;
    let count = 0;
    vi.stubGlobal("localStorage", {
      setItem: (_: string, json: string) => {
        const next = JSON.parse(json);
        if (++count === failAt) throw Error("没有空间");
        saved = next;
      },
    });
    expect(() => saveSample(d.id, { ...sample, open: 25 })).toThrow(
      "无法保存设计",
    );
    expect(count).toBe(failAt);
    expect(saved.outfit).toEqual(first.outfit);
    expect(saved.steps).toEqual(first.steps);
    expect(saved.wenpus.fitB_main).toBeDefined();
    expect(exportDesign(d.id)).toEqual(saved);
    const restored = await readSample(saved);
    expect(restored.ok && restored.sample.open).toBe(74);
    saveSample(d.id, { ...sample, open: 25 });
    expect(saved.outfit?.patterns.main).toBe("fitB_main");
    expect((await reopen(d.id)).open).toBe(25);
  },
);

it("内嵌花回和透明 PNG 后能核对工作台原稿，分享无解纹路径", async () => {
  const a = structuredClone(analysis);
  if (!validateAnalysis(a) || !a.cell || !a.motifs?.length) throw Error();
  const cell = a.wenpu_draft.motifs.cell;
  if (cell.kind !== "raster") throw Error();
  cell.href = a.cell.image = "/files/cells/an_met69767.png";
  const mask = "/files/motifs/an_met69767/m1-mask.png";
  a.motifs[0].mask = mask;
  a.motifs[0].bbox = [30, 10, 1, 1];
  vi.stubGlobal("localStorage", { setItem: vi.fn() });
  const d = createDesign({
    main: withMotifs(a.wenpu_draft, a.motifs).wenpu,
    source: { image: null, analysis: a, refs: [] },
  });
  const bytes = await readFile(
    resolve(
      import.meta.dirname,
      "../../../../../contracts/fixtures/analysis/met-69767-cell.png",
    ),
  );
  const transparent = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=",
    "base64",
  );
  const fetch = vi.fn(
    async (url: string) =>
      new Response(new Uint8Array(url === cell.href ? bytes : transparent), {
        headers: { "Content-Type": "image/png" },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("createImageBitmap", async () => ({ close: vi.fn() }));
  vi.stubGlobal(
    "FileReader",
    class {
      result = "";
      onload?: () => void;
      async readAsDataURL(blob: Blob) {
        this.result =
          "data:image/png;base64," +
          Buffer.from(await blob.arrayBuffer()).toString("base64");
        this.onload?.();
      }
    },
  );
  const sample = await startSample(d, "main", new AbortController().signal);
  saveSample(d.id, sample);
  saveSample(d.id, await reopen(d.id));
  expect(reapplyUrl(exportDesign(d.id))).toBeUndefined();
  const shared = snapshot(await reopen(d.id), at, d.id);
  expect(JSON.stringify(shared).includes("/files/")).toBe(false);
  expect((await restore(loadEngine, shared)).ok).toBe(true);
  expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(
    [cell.href, mask, mask.replace("-mask.png", "-cover.png")].sort(),
  );
  // 工作台本来已内嵌配图的情况，文件名相同也要核对内容。
  const embedded = exportDesign(d.id);
  const params = embedded.outfit?.params;
  if (!params) throw Error();
  params.workbench = { slot: "main", paths: {} };
  embedded.wenpus.main = embedded.wenpus.fitA_original;
  embedded.preview = structuredClone(params.preview);
  expect(reapplyUrl(embedded)).toBeUndefined();
  embedded.preview = { attachments: { "analysis-0.png": "另一张图" } };
  expect(reapplyUrl(embedded)).toContain("slot=main");
  updateWenpu(d.id, "main", { ...d.wenpus.main, name: "编辑位图" });
  expect(reapplyUrl(exportDesign(d.id))).toContain("slot=main");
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
    const legacy = exportDesign(d.id);
    expect(legacy.recognition).toEqual(record);
    if (!legacy.outfit) throw Error("缺少已保存的试样");
    delete legacy.outfit.params.workbench;
    const old = await readSample(legacy);
    expect(old.ok && old.sample.recognition).toEqual(shared.recognition);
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
function stubFileReader() {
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
}

it("带饰仅允许当前首选的基本区域，拒绝错配和未经草稿声明的文件", async () => {
  const d = structuredClone({
    ...demo,
    source: { ...demo.source, analysis },
    wenpus: { main: structuredClone(analysis.wenpu_draft) },
  }) as unknown as Design;
  const a = d.source.analysis;
  const w = d.wenpus.main;
  if (!a?.cell) throw Error();
  a.composition = "frieze";
  a.chosen = 0;
  a.cell.image = `/files/cells/${a.id}.png`;
  const href = `/files/cells/${a.id}-unit.png`;
  const unit = {
    kind: "raster" as const,
    href,
    px: [48, 36] as [number, number],
  };
  w.motifs.unit = unit;
  w.layers = [
    {
      id: "main",
      type: "frieze",
      group: "p2mg",
      items: [{ motif: "unit", at: [0.25, 0.25], size: 24 }],
    },
  ];
  const fetch = vi.fn(
    async () =>
      new Response("png", {
        headers: { "content-type": "image/png" },
      }),
  );
  vi.stubGlobal("fetch", fetch);
  const get = () => materialize(d, "main", new AbortController().signal);
  await expect(get()).rejects.toThrow(/不属于/);
  a.wenpu_draft = structuredClone(w);
  a.chosen = 1;
  await expect(get()).rejects.toThrow(/不属于/);
  a.chosen = 0;
  a.composition = "wallpaper";
  await expect(get()).rejects.toThrow(/不属于/);
  a.composition = "frieze";
  unit.href = "/files/cells/an_other-unit.png";
  await expect(get()).rejects.toThrow(/不属于/);
  expect(fetch).not.toHaveBeenCalled();
  unit.href = href;
  stubFileReader();
  const result = await get();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    href,
    expect.objectContaining({ mode: "same-origin", redirect: "error" }),
  );
  expect(result.files["analysis-0.png"]).toBe("data:image/png;base64,cG5n");
  expect(unit.href).toBe(href);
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
  stubFileReader();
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
