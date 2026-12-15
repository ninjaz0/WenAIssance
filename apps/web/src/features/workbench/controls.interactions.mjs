import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// DOM 工具放在忽略目录，避免改变仓库依赖与锁文件。
const require = createRequire(resolve("var/wb-test/package.json"));
const { JSDOM } = require("jsdom");
const { within, fireEvent } = require("@testing-library/dom");

let dom, root, screen, store;
beforeEach(async () => {
  dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Node",
    "localStorage",
    "MutationObserver",
  ])
    vi.stubGlobal(key, dom.window[key]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.getElementById("root"));
  screen = within(document.body);
  store = await import("../../app/design-store");
});

afterEach(async () => {
  await act(() => root.unmount());
  dom.window.close();
  vi.unstubAllGlobals();
});

async function open(id) {
  const { MemoryRouter } = await import("react-router");
  const { Shell } = await import("../../app/shell");
  await act(() =>
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [`/workbench/${id}`] },
        createElement(Shell),
      ),
    ),
  );
}
const field = (name) => screen.getByLabelText(name);
const click = (name) =>
  act(() => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const change = (name, value) =>
  act(() => {
    fireEvent.change(field(name), { target: { value } });
  });
async function enter(name, value) {
  await act(() => field(name).focus());
  await change(name, value);
  await act(() => {
    fireEvent.keyDown(field(name), { key: "Enter" });
  });
}

it("示例可另存，换群、换色、移动只按提交落盘，撤销和重做恢复同一份纹谱", async () => {
  await open("demo");
  expect(screen.getByRole("heading", { name: "无缝预览" })).toBeTruthy();
  await click("存为新设计");
  expect(localStorage.length).toBe(1);
  const stored = () => JSON.parse(localStorage.getItem(localStorage.key(0)));
  const main = () => stored().wenpus.main;
  expect(field("对称群").querySelector('option[value="p6m"]').disabled).toBe(
    true,
  );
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
  expect(w.layers[0].items[0].at).toEqual([0.32, 0.5]);
  expect(w.palette[1].hex).toBe("#A33824");
  expect(w.layers[0].group).toBe("p4");
  expect(store.exportDesign(stored().id)).toEqual(stored());
  await click("撤销");
  expect(field("中心 X").value).toBe("0.5");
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
  const { id } = store.createDesign({
    main: store.exportDesign("demo").wenpus.main,
  });
  await open(id);
  const main = () => store.exportDesign(id).wenpus.main;
  await enter("花瓣数", "10");
  await act(() => {
    fireEvent.click(field("带心"));
  });
  expect(field("对称群").querySelector('option[value="p4"]').disabled).toBe(
    true,
  );
  await click("套用靛青色卡");
  await change("添加图层", "frieze");
  await click("隐藏frieze-1");
  expect(main().layers[1].opacity).toBe(0);
  await click("显示frieze-1");
  await click("删除选中图层");
  expect(main().layers).toHaveLength(1);
  expect(main().motifs.flower.params.n).toBe(10);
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

it("按规格编辑卍字和龟背，参数与预览一起更新", async () => {
  const { id } = store.createDesign({
    main: store.exportDesign("demo").wenpus.main,
  });
  await open(id);
  const main = () => store.exportDesign(id).wenpus.main;
  const svg = () => document.querySelector(".wb-sheet").style.backgroundImage;
  await change("生成器类型", "wan");
  expect(field("第一折长度").value).toBe("20");
  const first = svg();
  await enter("第一折长度", "23");
  await enter("笔画宽度", "7");
  await change("旋向", "right");
  expect(svg()).not.toBe(first);
  expect(main().motifs.flower.params).toEqual({
    arm: 23,
    stroke: 7,
    direction: "right",
  });
  await change("生成器类型", "tortoise");
  expect(field("边线宽度").value).toBe("4");
  const second = svg();
  await enter("边线宽度", "6");
  await act(() => {
    fireEvent.click(field("双线"));
  });
  await change("中心装饰", "dot");
  expect(svg()).not.toBe(second);
  expect(main().motifs.flower.params).toEqual({
    stroke: 6,
    double: true,
    ornament: "dot",
  });
  expect(
    main().provenance.ops.filter((op) => op.op === "set_gen_param"),
  ).toHaveLength(6);
});

it("大纹谱的旧诊断即使晚到，也不覆盖最新检查结果", async () => {
  let worker;
  class Checker {
    postMessage(message) {
      this.latest = message.request;
    }
    terminate() {}
    constructor() {
      worker = this;
    }
  }
  vi.stubGlobal("Worker", Checker);
  const main = store.exportDesign("demo").wenpus.main;
  const layer = main.layers[0];
  const items = Array.from({ length: 51 }, () => layer.items[1]);
  const { id } = store.createDesign({
    main: { ...main, layers: [{ ...layer, items }] },
  });
  await open(id);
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
  const { default: main } = await import("./fixtures/met-69767-draft.json");
  const blob = new Blob(
    [await readFile(new URL("./fixtures/met-69767-cell.png", import.meta.url))],
    { type: "image/png" },
  );
  const fetchImage = vi.fn(async () => new Response(blob));
  vi.stubGlobal("fetch", fetchImage);
  const { id } = store.createDesign({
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
  const css = document.querySelector(".wb-sheet").style.backgroundImage;
  expect(decodeURIComponent(css)).toContain("data:image/png;base64,");
});
