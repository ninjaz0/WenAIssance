// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fireEvent, screen } from "@testing-library/dom";
import { type Diagnostic, validateDesign } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyOps, parse } from "../../../../../packages/wenpu/src/index";
import { createDesign, exportDesign } from "../../app/design-store";
import { Shell } from "../../app/shell";
import draft from "./fixtures/met-69767-draft.json";
import { region } from "./preview";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function open(id: string) {
  await act(() =>
    root.render(
      <MemoryRouter initialEntries={[`/workbench/${id}`]}>
        <Shell />
      </MemoryRouter>,
    ),
  );
  // jsdom 走浏览器路由，工作台组件按需加载。
  await act(() => vi.dynamicImportSettled());
}
const field = (name: string) => screen.getByLabelText(name);
const input = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const click = (name: string | RegExp) =>
  act(() => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const change = (name: string, value: string) =>
  act(() => {
    fireEvent.change(field(name), { target: { value } });
  });
async function enter(name: string, value: string) {
  await act(() => field(name).focus());
  await change(name, value);
  await act(() => {
    fireEvent.keyDown(field(name), { key: "Enter" });
  });
}

function background() {
  const sheet = document.querySelector<HTMLElement>(".wb-sheet");
  if (!sheet) throw Error("找不到纹样画布");
  return sheet.style.backgroundImage;
}

function stored() {
  const key = localStorage.key(0);
  const json = key && localStorage.getItem(key);
  const design: unknown = json && JSON.parse(json);
  if (!validateDesign(design)) throw Error("本机设计不符合契约");
  return design;
}

it("示例可另存，换群、换色、移动只按提交落盘，撤销和重做恢复同一份纹谱", async () => {
  await open("demo");
  expect(screen.getByRole("heading", { name: "无缝预览" })).toBeTruthy();
  await click("存为新设计");
  expect(localStorage.length).toBe(1);
  const main = () => stored().wenpus.main;
  expect(
    screen.getByRole<HTMLOptionElement>("option", { name: /^p6m / }).disabled,
  ).toBe(true);
  await change("对称群", "p4");
  await enter("墨色值", "#A33824");
  await act(() => field("中心 X").focus());
  await change("中心 X", "0.3");
  await change("中心 X", "0.32");
  expect(main().provenance.ops).toHaveLength(2);
  await act(() => field("中心 X").blur());
  const w = main();
  expect(w.provenance.ops.map((op) => op.op)).toEqual([
    "set_group",
    "set_color",
    "transform_item",
  ]);
  expect(w.provenance.human.map((step) => step.ops)).toEqual([
    [0, 1],
    [1, 2],
    [2, 3],
  ]);
  expect(w.layers[0]).toHaveProperty("items.0.at", [0.32, 0.5]);
  expect(w.palette[1].hex).toBe("#A33824");
  expect(w.layers[0].group).toBe("p4");
  expect(exportDesign(stored().id)).toEqual(stored());
  await click("撤销");
  expect(input("中心 X").value).toBe("0.5");
  expect(main().provenance.human).toHaveLength(2);
  await click("重做");
  expect(main()).toEqual(w);
  await enter("横向等分", "2");
  await click(/S001/);
  expect(screen.getByText(/建议值 160/)).toBeTruthy();
  expect(document.querySelector('[data-highlight="repeat"]')).toBeTruthy();
  await click("单元网格");
  await click("花回边框");
  await click("放大");
  expect(field("缩放比例").textContent).toBe("110%");
  expect(main().provenance.ops).toHaveLength(4);
});

it("选择生成器参数、带心、色卡和图层显隐，每个控件产生一条对应的操作", async () => {
  const { id } = createDesign({
    main: exportDesign("demo").wenpus.main,
  });
  await open(id);
  const main = () => exportDesign(id).wenpus.main;
  await enter("花瓣数", "10");
  await act(() => {
    fireEvent.click(field("带心"));
  });
  expect(
    screen.getByRole<HTMLOptionElement>("option", { name: /^p4 / }).disabled,
  ).toBe(true);
  await click("套用靛青色卡");
  await change("添加图层", "frieze");
  await click("隐藏frieze-1");
  expect(main().layers[1].opacity).toBe(0);
  await click("显示frieze-1");
  await click("删除选中图层");
  expect(main().layers).toHaveLength(1);
  expect(main().motifs.flower).toMatchObject({ params: { n: 10 } });
  expect(main().provenance.ops.map((op) => op.op)).toEqual([
    "set_gen_param",
    "set_centered",
    "swap_palette",
    "add_layer",
    "set_layer",
    "set_layer",
    "remove_layer",
  ]);
});

it("打开旧卍字保留回折和原始参数，切换形制同步范围、数值、预览和操作记录", async () => {
  const main = applyOps(
    exportDesign("demo").wenpus.main,
    [
      {
        op: "replace_motif",
        motif: "flower",
        def: { kind: "gen", gen: "wan", params: {}, fills: ["ink"] },
      },
    ],
    { actor: "human" },
  );
  await open(createDesign({ main }).id);
  expect(stored().wenpus.main).toEqual(main);
  function verify(style: string, label: string, value: string, max: string) {
    expect(input("形制").value).toBe(style);
    expect(input(label)).toMatchObject({ value, min: "14", max });
    expect(decodeURIComponent(background())).toContain(
      region(stored().wenpus.main),
    );
  }
  verify("legacy", "第一折长度", "20", "26");
  const legacy = background();
  await change("形制", "framed");
  verify("framed", "第一折长度", "25", "26");
  expect(background()).not.toBe(legacy);
  await enter("第一折长度", "26");
  verify("framed", "第一折长度", "26", "26");
  const framed = background();
  await change("形制", "linked");
  verify("linked", "折后主笔长", "25", "25");
  expect(background()).not.toBe(framed);
  await change("形制", "legacy");
  verify("legacy", "第一折长度", "20", "26");
  expect(background()).toBe(legacy);
  expect(stored().wenpus.main.provenance.ops.slice(1)).toEqual(
    [
      { style: "framed", arm: 25 },
      { arm: 26 },
      { style: "linked", arm: 25 },
      { style: "legacy", arm: 20 },
    ].map((params) => ({ op: "set_gen_param", motif: "flower", params })),
  );
});

it("切换到卍字显式保存直连参数，重复值和越界输入都不写入历史", async () => {
  const { id } = createDesign({ main: exportDesign("demo").wenpus.main });
  await open(id);
  await change("生成器类型", "wan");
  const saved = stored().wenpus.main;
  const params = { style: "linked", arm: 25, stroke: 8 };
  expect(saved.motifs.flower.params).toEqual(params);
  expect(saved.provenance.ops).toMatchObject([
    { op: "replace_motif", def: { gen: "wan", params } },
  ]);
  const first = background();
  await enter("折后主笔长", "25");
  await enter("折后主笔长", "26");
  expect(input("折后主笔长").validity.rangeOverflow).toBe(true);
  await act(() => field("折后主笔长").blur());
  expect(input("折后主笔长").value).toBe("25");
  expect(stored().wenpus.main).toEqual(saved);
  expect(background()).toBe(first);
  await click("撤销");
  expect(input("生成器类型").value).toBe("rosette");
});

it("按规格编辑卍字和龟背，参数与预览一起更新", async () => {
  const { id } = createDesign({
    main: exportDesign("demo").wenpus.main,
  });
  await open(id);
  const main = () => exportDesign(id).wenpus.main;
  await change("生成器类型", "wan");
  expect(input("折后主笔长").value).toBe("25");
  const first = background();
  await enter("折后主笔长", "23");
  expect(background()).not.toBe(first);
  await enter("笔画宽度", "7");
  await change("旋向", "right");
  expect(background()).not.toBe(first);
  expect(main().motifs.flower.params).toEqual({
    style: "linked",
    arm: 23,
    stroke: 7,
    direction: "right",
  });
  await change("生成器类型", "tortoise");
  expect(input("边线宽度").value).toBe("4");
  const second = background();
  await enter("边线宽度", "6");
  await act(() => {
    fireEvent.click(field("双线"));
  });
  await change("中心装饰", "dot");
  expect(background()).not.toBe(second);
  expect(main().motifs.flower.params).toEqual({
    stroke: 6,
    double: true,
    ornament: "dot",
  });
  expect(
    main().provenance.ops.filter((op) => op.op === "set_gen_param"),
  ).toHaveLength(6);
});

it("打开 Agent 换入的如意云头可调形制、中瓣高度和笔宽，也能来回切换生成器", async () => {
  const main = applyOps(
    exportDesign("demo").wenpus.main,
    [
      {
        op: "replace_motif",
        motif: "flower",
        def: { kind: "gen", gen: "ruyi_cloud", params: {}, fills: ["ink"] },
      },
    ],
    { actor: "ai", model: "mock" },
  );
  await open(createDesign({ main }).id);
  expect(input("生成器类型").value).toBe("ruyi_cloud");
  expect(input("形制").value).toBe("head");
  expect(input("中瓣高度")).toMatchObject({
    value: "22",
    min: "16",
    max: "28",
  });
  expect(input("肩部笔宽")).toMatchObject({ value: "9", min: "6", max: "10" });
  const head = background();
  await change("形制", "band");
  const band = background();
  expect(band).not.toBe(head);
  await enter("中瓣高度", "28");
  const raised = background();
  expect(raised).not.toBe(band);
  await enter("肩部笔宽", "6");
  expect(background()).not.toBe(raised);
  const edited = stored().wenpus.main;
  expect(edited.motifs.flower.params).toEqual({
    style: "band",
    peak: 28,
    stroke: 6,
  });
  expect(edited.provenance.ops.slice(1)).toEqual(
    [{ style: "band" }, { peak: 28 }, { stroke: 6 }].map((params) => ({
      op: "set_gen_param",
      motif: "flower",
      params,
    })),
  );
  await change("生成器类型", "rosette");
  expect(input("花瓣数").value).toBe("8");
  await change("生成器类型", "ruyi_cloud");
  expect(input("形制").value).toBe("head");
  expect(background()).toBe(head);
});

it("大纹谱的旧诊断即使晚到，也不覆盖最新检查结果", async () => {
  class Checker {
    static current: Checker;
    latest = 0;
    declare onmessage: (event: {
      data: { request: number; diagnostics: Diagnostic[] };
    }) => void;
    postMessage(message: { request: number }) {
      this.latest = message.request;
    }
    terminate() {}
    constructor() {
      Checker.current = this;
    }
  }
  vi.stubGlobal("Worker", Checker);
  const main = exportDesign("demo").wenpus.main;
  const layer = main.layers[0];
  if (layer.type !== "wallpaper") throw Error("示例需包含四方连续");
  const items = Array.from({ length: 51 }, () => layer.items[1]);
  const { id } = createDesign({
    main: { ...main, layers: [{ ...layer, items }] },
  });
  await open(id);
  const worker = Checker.current;
  const initial = worker.latest;
  await change("对称群", "p4");
  expect(worker.latest).toBeGreaterThan(initial);
  expect(screen.getByText("正在检查…")).toBeTruthy();
  await act(() =>
    worker.onmessage({ data: { request: worker.latest, diagnostics: [] } }),
  );
  await act(() =>
    worker.onmessage({
      data: {
        request: initial,
        diagnostics: [{ level: "error", rule: "S001", message: "旧结果" }],
      },
    }),
  );
  expect(screen.getByText("检查通过")).toBeTruthy();
  expect(screen.queryByText(/旧结果/)).toBeNull();
});

it("A 的位图草稿载入后，画布用内嵌图片平铺", async () => {
  // jsdom 26 的 Blob 没有 arrayBuffer，使用与 Node Response 配套的实现。
  vi.stubGlobal("Blob", NodeBlob);
  const main = parse(draft);
  const image = await readFile(
    resolve(import.meta.dirname, "fixtures/met-69767-cell.png"),
  );
  const fetchImage = vi.fn(
    async (_url: URL) =>
      new Response(new Uint8Array(image), {
        headers: { "Content-Type": "image/png" },
      }),
  );
  vi.stubGlobal("fetch", fetchImage);
  const { id } = createDesign({
    main,
    source: {
      image: null,
      analysis: { id: "an_met69767" },
      refs: main.sources,
    },
  });
  await open(id);
  expect(fetchImage).toHaveBeenCalledTimes(1);
  expect(fetchImage.mock.calls[0][0].pathname).toContain("met-69767-cell.png");
  expect(screen.queryByRole("alert")?.textContent).toBeUndefined();
  expect(decodeURIComponent(background())).toContain("data:image/png;base64,");
});
