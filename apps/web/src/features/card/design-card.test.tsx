import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { validateRecognition } from "@wenaissance/contracts";
import derived from "../../../../../contracts/fixtures/wenpu/derived.json";
import near from "../../../../../contracts/fixtures/recognition/near-references.json";
import recognized from "../../../../../contracts/fixtures/recognition/met-69767.json";
import { skirt } from "../../../../../packages/garment/src/pleat";
import {
  restore,
  type Sample,
  snapshot,
} from "../../../../../packages/garment/src/sample";
import {
  createDesign,
  exportDesign,
  setRecognition,
  updateWenpu,
} from "../../app/design-store";
import { readSample, saveSample, startSample } from "../garment/design";
import { loadEngine, makeCollection } from "../garment/engine";
import { markedPng } from "../garment/export";
import CardRoute from "./card";
import { DesignCard } from "./design-card";
import { savePoster } from "./poster";

vi.mock("../garment/export", () => ({
  download: vi.fn(),
  markedPng: vi.fn(async () => new Blob()),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("从旧链接直达本机设计卡时先核对副槽位，公开分享不读本机记录", async () => {
  vi.stubGlobal("localStorage", { setItem: vi.fn() });
  const main = exportDesign("demo").wenpus.main;
  const { id } = createDesign({ main });
  updateWenpu(id, "border", main);
  saveSample(
    id,
    await startSample(exportDesign(id), "border", new AbortController().signal),
  );
  updateWenpu(id, "border", { ...main, name: "改稿" });
  const visit = (route: string) =>
    renderToStaticMarkup(
      <MemoryRouter initialEntries={[`/${route}/${id}`]}>
        <Routes>
          <Route path="/card/:designId" element={<CardRoute />} />
          <Route path="/s/:shareId" element={<CardRoute />} />
        </Routes>
      </MemoryRouter>,
    );
  const card = visit("card");
  expect(card).toContain(`/garment/${id}?from=workbench&amp;slot=border`);
  expect(card).toContain("重新着纹");
  expect(card).not.toContain("保存并生成只读链接");
  expect(card).not.toContain("下载设计卡 PNG");
  expect(visit("s")).not.toContain("重新着纹");
});

async function posterText(sample: Sample) {
  const drawn: string[] = [];
  const ctx = {
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: (value: string) => drawn.push(value),
  };
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ctx }),
  });
  await savePoster(document.createElement("canvas"), sample);
  return [drawn.join("\n"), vi.mocked(markedPng).mock.calls[0][1]];
}

it.each(["内置示例", "独立导入"])(
  "切换到%s后，卡片、分享和 PNG 只署当前来源",
  async (mode) => {
    vi.stubGlobal("localStorage", { setItem: vi.fn() });
    if (!validateRecognition(recognized)) throw Error("识纹示例无效");
    const old = recognized.similar[0].source;
    const step = {
      actor: "ai" as const,
      at: recognized.model.at,
      action: "识纹",
      model: recognized.model.name,
      note: old.title,
    };
    const { id } = createDesign({
      main: exportDesign("demo").wenpus.main,
      source: { image: null, analysis: null, refs: [old] },
      steps: [step],
    });
    setRecognition(id, recognized);
    const first = await startSample(
      exportDesign(id),
      "main",
      new AbortController().signal,
    );
    saveSample(id, first);
    const previous = await readSample(exportDesign(id));
    if (!previous.ok) throw Error(previous.reason);
    expect(previous.sample.recognition?.id).toBe(recognized.id);
    const collection =
      mode === "独立导入" ? await makeCollection(derived, 0) : undefined;
    saveSample(id, { ...previous.sample, collection, workbench: undefined });
    const design = exportDesign(id);
    expect(design.source.refs).toEqual([old]);
    expect(design.recognition).toEqual(recognized);
    expect(design.steps[0]).toEqual(step);
    const local = await readSample(design);
    if (!local.ok) throw Error(local.reason);
    const data = snapshot(local.sample, recognized.model.at, id);
    expect(data.recognition).toBeNull();
    expect(data.source.refs).toEqual(collection?.origin.sources ?? []);
    expect(data.steps).toEqual(design.steps.slice(-1));
    const shared = await restore(loadEngine, data);
    if (!shared.ok) throw Error(shared.reason);
    for (const output of [
      renderToStaticMarkup(<DesignCard {...local.sample} />),
      renderToStaticMarkup(<DesignCard {...shared.sample} />),
      ...(await posterText(local.sample)),
    ]) {
      expect(output).not.toContain(old.title);
      expect(output).not.toContain(recognized.model.name);
      if (collection) expect(output).toContain(derived.sources[0].title);
    }
  },
);

it.each([
  near,
  { ...near, model: { ...near.model, name: "Qwen VL" } },
  recognized,
])(
  "设计卡、分享页和导出 PNG 同步标识识纹模型与候选 $id $model.name",
  async (record) => {
    const at = record.model.at;
    const data = snapshot(
      { params: skirt, scarf: false, color: 0, repeat: 80, open: 74 },
      at,
      "ds_card",
    );
    const load = async (): Promise<never> => {
      throw Error("内置方案无需加载引擎");
    };
    const local = await restore(load, { ...data, recognition: record });
    if (!local.ok) throw Error(local.reason);
    const shared = await restore(load, snapshot(local.sample, at, "ds_public"));
    if (!shared.ok) throw Error(shared.reason);
    const lines = [
      `识纹 · AI 生成 · ${record.model.name}`,
      record.out_of_taxonomy
        ? "不在 24 类母题内（以下为表内相近参考，AI 生成）"
        : "候选母题",
      record.motifs.map((m) => m.name).join("、"),
    ];
    for (const card of [local, shared]) {
      const html = renderToStaticMarkup(<DesignCard {...card.sample} />);
      for (const line of lines) expect(html).toContain(line);
      expect(html).not.toContain(record.rationale);
    }
    const [drawing, metadata] = await posterText(shared.sample);
    for (const line of lines) {
      expect(drawing).toContain(line);
      expect(metadata).toContain(line);
    }
    expect(metadata).not.toContain(record.rationale);
  },
);
