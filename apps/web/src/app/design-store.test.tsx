import {
  type Step,
  validateAnalysis,
  validateDesign,
  validateRecognition,
  validateWenpu,
} from "@wenaissance/contracts";
import { useSyncExternalStore } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import analysis from "../../../../contracts/fixtures/analysis/met-69767.json";
import demo from "../../../../contracts/fixtures/design/demo.json";
import recognitionFixture from "../../../../contracts/fixtures/recognition/met-69767.json";
import derived from "../../../../contracts/fixtures/wenpu/derived.json";
import {
  createDesign,
  exportDesign,
  setOutfit,
  setRecognition,
  updateWenpu,
  useDesign,
} from "./design-store";

vi.mock("react", { spy: true });

if (!validateRecognition(recognitionFixture)) throw Error("识纹示例无效");
const recognition = recognitionFixture;
const files = new Map<string, string>();
const {
  wenpus: { main },
  outfit,
} = exportDesign("demo");
const at = "2026-12-15T04:00:00.000Z";
const step: Step = {
  at,
  actor: "human",
  action: "换纹谱",
  model: null,
  note: null,
};

beforeEach(() => {
  files.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => files.get(key) ?? null,
    setItem: (key: string, value: string) => files.set(key, value),
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Reader({ id }: { id: string }) {
  return useDesign(id)?.name ?? "无设计";
}

it("demo 和 ds_demo 读取同一份示例，试改不写回种子", async () => {
  expect(renderToStaticMarkup(<Reader id="demo" />)).toBe(demo.name);
  expect(exportDesign("demo")).toEqual(demo);
  setOutfit("demo", null);
  expect(exportDesign("ds_demo").outfit).toBeNull();
  expect(files.size).toBe(0);
  vi.resetModules();
  const fresh = await import("./design-store");
  expect(fresh.exportDesign("demo")).toEqual(demo);
});

it("创建不同编号的设计，保存 UTC 时间、默认值与独立的导出副本", () => {
  const input = structuredClone(main);
  const design = createDesign({ main: input });
  expect(design).toEqual({
    version: "0.1",
    id: expect.stringMatching(/^ds_[A-Za-z0-9_-]+$/),
    name: main.name,
    created: at,
    updated: at,
    source: { image: null, analysis: null, refs: [] },
    wenpus: { main },
    outfit: null,
    recognition: null,
    steps: [],
  });
  expect(createDesign({ main }).id).not.toBe(design.id);
  input.name = "修改外部输入";
  const copy = exportDesign(design.id);
  expect(copy).toEqual(design);
  copy.wenpus.main.name = "修改导出结果";
  expect(exportDesign(design.id).wenpus.main.name).toBe(main.name);
});

it("更新主纹和其他槽位、着纹方案与识纹结果，刷新后能导出符合契约的完整设计", async () => {
  if (!validateAnalysis(analysis)) throw Error("解纹示例无效");
  const source = {
    image: `/files/images/${analysis.image.id}.png`,
    analysis,
    refs: analysis.wenpu_draft.sources,
  };
  const design = createDesign({ name: "试样", source, main });
  const { id } = design;
  const updated = "2026-12-15T05:00:00.000Z";
  vi.setSystemTime(new Date(updated));
  if (!validateWenpu(derived)) throw Error("派生示例无效");
  updateWenpu(id, "original", main);
  updateWenpu(id, "main", derived, step);
  const fit = { ...step, at: updated, action: "着纹" };
  setOutfit(id, outfit, fit);
  setRecognition(id, recognition);
  const expected = {
    ...design,
    source,
    name: "试样",
    wenpus: { original: main, main: derived },
    outfit,
    recognition,
    steps: [step, fit],
    created: at,
    updated,
  };
  expect(exportDesign(id)).toEqual(expected);
  expect(
    JSON.parse(files.get(`wenaissance:v0.1:design:${id}`) ?? "null"),
  ).toEqual(expected);
  vi.resetModules();
  const fresh = await import("./design-store");
  const restored = fresh.exportDesign(id);
  expect(restored).toEqual(expected);
  expect(validateDesign(restored)).toBe(true);
  fresh.setOutfit(id, null);
  expect(fresh.exportDesign(id)).toEqual({ ...expected, outfit: null });
});

it("两个 useDesign 订阅者收到同一个新快照，取消订阅后停止通知", () => {
  const { id } = createDesign({ main });
  // 服务端渲染不挂载订阅，直接使用两个组件交给 React 的订阅函数和快照读取器。
  const hook = vi.mocked(useSyncExternalStore).mockClear();
  renderToStaticMarkup(
    <>
      <Reader id={id} />
      <Reader id={id} />
    </>,
  );
  const [first, second] = hook.mock.calls.map(([subscribe, snapshot]) => {
    const notify = vi.fn(snapshot);
    return { snapshot, notify, stop: subscribe(notify) };
  });
  try {
    const before = first.snapshot();
    expect(second.snapshot()).toBe(before);
    setOutfit(id, outfit);
    const current = first.snapshot();
    expect(current).not.toBe(before);
    expect(current).toMatchObject({ outfit });
    expect(first.notify.mock.results[0].value).toBe(current);
    expect(second.notify.mock.results[0].value).toBe(current);
    first.stop();
    setOutfit(id, null);
    expect(first.notify).toHaveBeenCalledTimes(1);
    expect(second.notify).toHaveBeenCalledTimes(2);
  } finally {
    first.stop();
    second.stop();
  }
});

it("拒绝无效契约、悬空槽位和存储失败，保留原快照", () => {
  expect(() => createDesign({ main: { ...main, id: "bad" } })).toThrow("契约");
  expect(files.size).toBe(0);
  const design = createDesign({ main });
  const { id } = design;
  expect(() => updateWenpu(id, "main", main, { ...step, actor: "ai" })).toThrow(
    "契约",
  );
  if (!outfit) throw Error("缺少方案示例");
  expect(() =>
    setOutfit(id, { ...outfit, patterns: { main: "absent" } }),
  ).toThrow("纹谱");
  expect(() =>
    setOutfit(id, { ...outfit, patterns: { main: "main" } }),
  ).toThrow("槽位");
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
    throw Error("空间不足");
  });
  expect(() => setOutfit(id, outfit)).toThrow("无法保存设计");
  expect(exportDesign(id)).toEqual(design);
  expect([...files.values()]).toEqual([JSON.stringify(design)]);
});

it("忽略损坏、契约不符和编号不匹配的缓存，未知设计不能被隐式创建", () => {
  for (const json of ["{", "{}", JSON.stringify(demo)]) {
    files.set("wenaissance:v0.1:design:ds_missing", json);
    expect(renderToStaticMarkup(<Reader id="ds_missing" />)).toBe("无设计");
    expect(() => exportDesign("ds_missing")).toThrow("找不到设计");
    expect(() => setRecognition("ds_missing", recognition)).toThrow(
      "找不到设计",
    );
    expect([...files.values()]).toEqual([json]);
  }
});

it("保留着纹页记录中附带的 preview 字段", () => {
  const preview = { color: 2, open: 70, attachments: {} };
  const id = "ds_preview";
  files.set(
    `wenaissance:v0.1:design:${id}`,
    JSON.stringify({ ...demo, id, preview }),
  );
  setRecognition(id, recognition);
  expect(exportDesign(id).preview).toEqual(preview);
});

it("读取契约收口前的旧设计：不合规的解纹、识纹快照置为 null，其余内容保留", () => {
  if (!validateAnalysis(analysis)) throw Error("解纹示例无效");
  const legacy = (patch: object) => ({ ...demo, ...patch });
  const placeholder = legacy({
    id: "ds_legacy",
    source: { image: null, analysis: { id: "an_1" }, refs: [] },
    recognition: { motifs: [], out_of_taxonomy: true },
  });
  const json = JSON.stringify(placeholder);
  files.set("wenaissance:v0.1:design:ds_legacy", json);
  expect(renderToStaticMarkup(<Reader id="ds_legacy" />)).toBe(demo.name);
  const read = exportDesign("ds_legacy");
  expect(read.source.analysis).toBeNull();
  expect(read.recognition).toBeNull();
  expect(read.wenpus).toEqual(demo.wenpus);
  expect(read.steps).toEqual(demo.steps);
  // 只在读取时迁移，不改写本地缓存里的原始记录
  expect(files.get("wenaissance:v0.1:design:ds_legacy")).toBe(json);

  // 合规的快照原样保留，只把不合规的那一项置空
  files.set(
    "wenaissance:v0.1:design:ds_mixed",
    JSON.stringify(
      legacy({
        id: "ds_mixed",
        source: { image: null, analysis, refs: [] },
        recognition: { motifs: [] },
      }),
    ),
  );
  const mixed = exportDesign("ds_mixed");
  expect(mixed.source.analysis).toEqual(analysis);
  expect(mixed.recognition).toBeNull();

  // 其他字段不合规的旧记录仍按损坏处理
  files.set(
    "wenaissance:v0.1:design:ds_broken",
    JSON.stringify(
      legacy({ id: "ds_broken", name: 1, recognition: { motifs: [] } }),
    ),
  );
  expect(renderToStaticMarkup(<Reader id="ds_broken" />)).toBe("无设计");
});

it("写入仍须完全合规，不合规的识纹快照不会被静默置空", () => {
  const { id } = createDesign({ main });
  expect(() =>
    setRecognition(id, { motifs: [] } as unknown as typeof recognition),
  ).toThrow("设计不符合契约");
  expect(exportDesign(id).recognition).toBeNull();
});
