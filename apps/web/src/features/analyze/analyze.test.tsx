// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { validateAnalysis, validateDesign } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import sample from "../../../../../contracts/fixtures/recognition/met-69767.json";
import { exportDesign } from "../../app/design-store";
import { Shell } from "../../app/shell";
import * as api from "./api";

if (!validateAnalysis(fixture)) throw new Error("示例解纹结果不合契约");
const base = fixture;
/** gate 未放行前回复不返回；它不理会 abort，用来确认页面自己会丢掉过期的回复。 */
type Reply = { status: number; body: unknown; gate?: Promise<unknown> };
let replies: Reply[];
let calls: { url: string; init: RequestInit }[];
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom 没有 PointerEvent，拖框测试要带坐标。
  if (typeof PointerEvent === "undefined")
    vi.stubGlobal("PointerEvent", MouseEvent);
  // jsdom 没有 WebGL 和二维画布，外壳按设备不支持画布处理。上传重绘另在 api.test.ts 测试。
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(api, "prepare").mockImplementation(async (file) => file);
  replies = [];
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const reply = replies.shift();
      if (!reply) throw new Error(`没有准备 ${url} 的回复`);
      if (reply.gate) await reply.gate;
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  URL.createObjectURL = (blob: Blob) =>
    `blob:${blob instanceof File ? blob.name : "upload"}`;
  URL.revokeObjectURL = () => {};
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function open(path = "/analyze") {
  await act(() =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Shell />
      </MemoryRouter>,
    ),
  );
  await act(() => vi.dynamicImportSettled());
}

/** 轮询直到 get 不再抛错；每轮让出一次事件循环并刷新 React 状态。 */
async function until<T>(get: () => T, rounds = 100): Promise<T> {
  for (let i = 0; i < rounds; i++) {
    try {
      return get();
    } catch {
      await act(() => new Promise((done) => setTimeout(done, 5)));
    }
  }
  return get();
}

function jpeg(name = "met.jpg") {
  return new File([new Uint8Array([0xff, 0xd8, 0xff])], name, {
    type: "image/jpeg",
  });
}

async function choosePicture(file: File) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText("选择图片"), {
      target: { files: [file] },
    });
  });
}

async function upload(width = 4000, height = 2722, file = jpeg()) {
  await choosePicture(file);
  // 上传前的处理是异步的，等预览出现。
  const img = await until(() =>
    screen.getByAltText<HTMLImageElement>("待解纹的图片"),
  );
  Object.defineProperty(img, "naturalWidth", { value: width });
  Object.defineProperty(img, "naturalHeight", { value: height });
  await act(async () => {
    fireEvent.load(img);
  });
}

const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

function sent(i: number) {
  const body = calls[i]?.init.body;
  if (!(body instanceof FormData)) throw new Error("请求体不是表单");
  return body;
}

function headers(i: number) {
  return new Headers(calls[i]?.init.headers);
}

it("上传整图解纹，显示候选、循环单元和配色，切换候选后高亮跟着变", async () => {
  await open();
  expect(screen.getByRole("heading", { name: "识纹与解纹" })).toBeTruthy();
  await upload();
  const palette = [
    { hex: "#2B3A67", name: "藏青", approx: true, share: 0.62 },
    { hex: "#C9A45C", name: "乌金", approx: true, share: 0.29 },
    { hex: "#8C2F2F", name: "胭脂", approx: true, share: 0.09 },
  ];
  replies.push({ status: 200, body: { ...base, palette, warnings: [] } });
  await click("开始解纹");

  expect(calls[0]?.url).toBe("/api/analyze");
  expect(sent(0).get("roi")).toBeNull();
  expect(sent(0).get("file")).toBeInstanceOf(Blob);
  expect(
    screen.getByAltText<HTMLImageElement>("框选拉正后的工作图").src,
  ).toContain(`/files/work/${base.id}.png`);
  expect(document.querySelectorAll(".az-lattice line").length).toBeGreaterThan(
    0,
  );
  expect(screen.getByAltText("循环单元")).toBeTruthy();
  expect(screen.getByAltText("证据图")).toBeTruthy();
  for (const swatch of palette) {
    expect(screen.getByText(`近似色名：${swatch.name}`)).toBeTruthy();
  }
  expect(screen.getByText("#2B3A67 · 62%")).toBeTruthy();
  expect(screen.queryByText(/暂无色名/)).toBeNull();
  const first = screen.getByRole("button", { name: "候选 1" });
  expect(first.getAttribute("aria-pressed")).toBe("true");

  replies.push({
    status: 200,
    body: {
      ...base,
      chosen: 1,
      palette: [{ hex: "#D6ECF0", name: "月白", approx: true, share: 1 }],
      warnings: [],
    },
  });
  await click("候选 2");
  expect(screen.queryByText("近似色名：藏青")).toBeNull();
  expect(screen.getByText("近似色名：月白")).toBeTruthy();
  expect(screen.getByText("#D6ECF0 · 100%")).toBeTruthy();
  expect(calls[1]?.url).toBe(`/api/analyze/${base.id}/choose`);
  expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ index: 1 });
  expect(
    screen.getByRole("button", { name: "候选 2" }).getAttribute("aria-pressed"),
  ).toBe("true");
});

it("旧结果缺少色名时保留色值和比例，不添加近似标识", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  const swatches = screen.getByRole("list", { name: "配色色卡" });
  expect(swatches.textContent).toContain("#2B3A67 · 62%");
  expect(swatches.textContent).not.toMatch(/近似|暂无色名/);
});

it("矩形框选按原图像素随请求发送，过小的框不发请求", async () => {
  await open();
  await upload(4000, 2000);
  await click("矩形");
  const svg = screen.getByLabelText("框选区域");
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 400, height: 200 }) as DOMRect;

  const drag = async (from: [number, number], to: [number, number]) => {
    await act(async () => {
      fireEvent.pointerDown(svg, { clientX: from[0], clientY: from[1] });
      fireEvent.pointerMove(svg, { clientX: to[0], clientY: to[1] });
      fireEvent.pointerUp(svg);
    });
  };

  await drag([10, 10], [11, 12]);
  await click("开始解纹");
  expect(calls).toHaveLength(0);
  expect(screen.getByRole("alert").textContent).toMatch(/太小/);

  await drag([300, 150], [50, 20]);
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(JSON.parse(String(sent(0).get("roi")))).toEqual({
    type: "rect",
    points: [
      [500, 200],
      [3000, 200],
      [3000, 1500],
      [500, 1500],
    ],
  });
});

it("四点框选给出内缩的初始框", async () => {
  await open();
  await upload(1000, 500);
  await click("四点");
  expect(document.querySelectorAll(".az-corner")).toHaveLength(4);
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(JSON.parse(String(sent(0).get("roi")))).toEqual({
    type: "quad",
    points: [
      [100, 50],
      [900, 50],
      [900, 450],
      [100, 450],
    ],
  });
});

it("服务要访问码时提示输入，带上访问码重试", async () => {
  await open();
  await upload();
  replies.push({
    status: 401,
    body: { error: { code: "access_code", message: "需要访问码" } },
  });
  await click("开始解纹");
  expect(screen.getByRole("alert").textContent).toMatch(/访问码/);
  expect(headers(0).has("X-Access-Code")).toBe(false);

  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "  " },
  });
  await click("继续");
  expect(screen.getByRole("alert").textContent).toContain("请输入访问码");
  expect(calls).toHaveLength(1);

  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "不可编码的示例" },
  });
  await click("继续");
  expect(screen.getByRole("alert").textContent).toContain("无法发送的字符");
  expect(sessionStorage.length).toBe(0);
  expect(calls).toHaveLength(1);

  replies.push({ status: 200, body: base });
  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "secret" },
  });
  await click("继续");
  expect(headers(1).get("X-Access-Code")).toBe("secret");
  expect(calls[1]?.init.redirect).toBe("error");
  expect(screen.queryByLabelText("访问码")).toBeNull();
  expect(screen.getByRole("button", { name: "生成纹谱" })).toBeTruthy();
});

it("服务报错时显示服务给的原因，结果不合契约时拒收", async () => {
  await open();
  await upload();
  replies.push({
    status: 422,
    body: { error: { code: "bad_image", message: "读不出这张图" } },
  });
  await click("开始解纹");
  expect(screen.getByRole("alert").textContent).toBe("读不出这张图");

  replies.push({ status: 200, body: { ...base, chosen: 5 } });
  await click("开始解纹");
  expect(screen.getByRole("alert").textContent).toMatch(/不符合契约/);
  expect(screen.queryByRole("button", { name: "生成纹谱" })).toBeNull();
});

it("生成纹谱把草稿和解纹结果存进设计，并跳到工作台", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  await click("生成纹谱");
  await act(() => vi.dynamicImportSettled());
  expect(screen.getByRole("heading", { name: "无缝预览" })).toBeTruthy();

  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.wenpus.main).toEqual(base.wenpu_draft);
  expect(design.source.analysis?.id).toBe(base.id);
  expect(design.source.refs).toEqual(base.wenpu_draft.sources);
  expect(screen.queryByRole("heading", { name: "识纹与解纹" })).toBeNull();
});

it("竖向带饰转正后预览一行，保留群名和基本区域进入工作台", async () => {
  await open();
  await upload();
  const draft = {
    ...base.wenpu_draft,
    motifs: {
      ...base.wenpu_draft.motifs,
      unit: {
        kind: "raster",
        href: "/files/cells/band-unit.png",
        px: [140, 200],
      },
    },
    layers: [
      {
        id: "main",
        type: "frieze",
        group: "p11g",
        items: [{ motif: "unit", at: [0.25, 0.5], size: 35 }],
      },
    ],
  };
  replies.push({
    status: 200,
    body: {
      ...base,
      composition: "frieze",
      lattices: [{ ...base.lattices[0], a: [0, 280], b: [0, 0] }],
      symmetry: {
        group: "p11g",
        confidence: 0.73,
        ops: [
          {
            type: "glide",
            score: 0.96,
            axis: { point: [590, 420], dir: [0, 1] },
          },
        ],
      },
      wenpu_draft: draft,
    },
  });
  await click("开始解纹");
  expect(screen.getByText(/竖直重复，每周期 280.0 像素/)).toBeTruthy();
  expect(screen.getByText(/沿带滑移半周期 0.96/)).toBeTruthy();
  await act(async () => {
    fireEvent.change(screen.getByRole("combobox", { name: "纠正对称群" }), {
      target: { value: "p2" },
    });
  });
  expect(
    screen.getByRole("status", { name: "对称群修订" }).textContent,
  ).toContain("基本区域按 p11g 展开带饰");
  expect(
    screen.getByLabelText("带饰转正后连续三个周期").style.backgroundRepeat,
  ).toBe("repeat-x");
  await click("播放 X 光");
  await click("跳到纹谱");
  expect(screen.getByLabelText("循环单元平铺预览").style.backgroundRepeat).toBe(
    "repeat-x",
  );
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("带饰设计不合契约");
  expect(design.source.analysis?.composition).toBe("frieze");
  expect(design.wenpus.main).toEqual(draft);
  expect(design.steps[0]?.note).toContain("人工改为 p2");
  expect(design.steps[0]?.note).toContain("基本区域按 p11g 展开带饰");
});

it("点选母题后生成纹谱：矢量母题单独成层，位图母题兜底，移除的不带进设计", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  const surface = button("在图上点选母题");
  // 280×200 的循环单元按 560×400 显示，外层按钮还有一圈 1px 边框。
  Object.defineProperty(surface, "getBoundingClientRect", {
    value: () => ({ left: 9, top: 19, width: 562, height: 402 }),
  });
  Object.defineProperty(surface.querySelector("img"), "getBoundingClientRect", {
    value: () => ({ left: 10, top: 20, width: 560, height: 400 }),
  });
  const pickAt = (clientX: number, clientY: number) =>
    act(async () => {
      fireEvent.click(surface, { clientX, clientY });
    });
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><path d="M0 0L40 0L40 30Z" fill="#C9A45C"/></svg>';
  replies.push({
    status: 200,
    body: {
      id: "m1",
      bbox: [100, 80, 40, 30],
      mask: "/files/motifs/an_x/m1.png",
      svg,
    },
  });
  const beforeBorder = calls.length;
  await pickAt(9, 220);
  expect(calls).toHaveLength(beforeBorder);
  await pickAt(251, 221);
  expect(calls.at(-1)?.url).toBe(`/api/analyze/${base.id}/motif`);
  expect(JSON.parse(String(calls.at(-1)?.init.body))).toEqual({
    x: 120,
    y: 100,
  });
  await until(() => screen.getByText("矢量 · 1 色"));

  replies.push({
    status: 422,
    body: { error: { code: "ground", message: "点到了底色，请点在花纹上" } },
  });
  await pickAt(12, 22);
  expect(screen.getByRole("alert").textContent).toContain("点到了底色");

  replies.push({
    status: 200,
    body: {
      id: "m2",
      bbox: [0, 0, 20, 20],
      mask: "/files/motifs/an_x/m2.png",
      svg: null,
    },
  });
  await pickAt(30, 40);
  await until(() => screen.getByText("位图 · 矢量化效果不好，保留位图"));
  replies.push({
    status: 200,
    body: {
      id: "m3",
      bbox: [200, 10, 20, 20],
      mask: "/files/motifs/an_x/m3.png",
      svg: null,
    },
  });
  await pickAt(568, 60);
  expect(JSON.parse(String(calls.at(-1)?.init.body))).toEqual({
    x: 279,
    y: 20,
  });
  await until(() => screen.getByAltText("母题 m3"));
  const removeButtons = screen.getAllByRole("button", { name: "移除" });
  await act(async () => {
    fireEvent.click(removeButtons[2]);
  });
  expect(screen.queryByAltText("母题 m3")).toBeNull();

  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  const main = design.wenpus.main;
  expect(main.layers.map((l) => l.id)).toEqual([
    "main",
    "motif-cover",
    "motifs",
  ]);
  expect(main.motifs.motif_m1?.kind).toBe("path");
  expect(main.motifs.motif_m2?.kind).toBe("raster");
  expect(main.motifs.motif_m3).toBeUndefined();
  expect(design.source.analysis?.motifs.map((m) => m.id)).toEqual(["m1", "m2"]);
});

function deferred() {
  let open = () => {};
  const gate = new Promise<void>((done) => {
    open = done;
  });
  return { gate, open: () => act(async () => open()) };
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

it("解纹进行中换图：旧请求被取消，迟到的旧结果不显示也不能生成纹谱", async () => {
  await open();
  await upload(4000, 2722, jpeg("a.jpg"));
  const late = deferred();
  replies.push({ status: 200, body: base, gate: late.gate });
  await click("开始解纹");
  expect(screen.getByRole("status").textContent).toMatch(/解纹/);

  await upload(1000, 500, jpeg("b.jpg"));
  expect(calls[0]?.init.signal?.aborted).toBe(true);
  await late.open();
  expect(screen.queryByRole("button", { name: "生成纹谱" })).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(
    screen.getByAltText<HTMLImageElement>("待解纹的图片").getAttribute("src"),
  ).toBe("blob:b.jpg");

  const other = { ...base, id: "an_b" };
  replies.push({ status: 200, body: other });
  await click("开始解纹");
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.source.analysis?.id).toBe("an_b");
});

it("先选的图准备得慢：后选的图为准，旧图准备完也不覆盖预览", async () => {
  await open();
  const slow = deferred();
  vi.mocked(api.prepare).mockImplementation(async (file) => {
    if (file.name === "a.jpg") await slow.gate;
    return file;
  });
  await choosePicture(jpeg("a.jpg"));
  await upload(1000, 500, jpeg("b.jpg"));
  await slow.open();
  expect(screen.getAllByAltText("待解纹的图片")).toHaveLength(1);
  expect(
    screen.getByAltText<HTMLImageElement>("待解纹的图片").getAttribute("src"),
  ).toBe("blob:b.jpg");
  expect(screen.queryByRole("status")).toBeNull();
});

it("整图解纹要访问码时换图：访问码表单作废，不会对新图重发旧请求", async () => {
  await open();
  await upload();
  replies.push({ status: 401, body: { error: { code: "a", message: "m" } } });
  await click("开始解纹");
  expect(screen.getByLabelText("访问码")).toBeTruthy();
  await upload(1000, 500, jpeg("b.jpg"));
  expect(screen.queryByLabelText("访问码")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(calls).toHaveLength(1);
});

it("切换候选要访问码时换图：不会发出没有编号的切换请求", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  replies.push({ status: 401, body: { error: { code: "a", message: "m" } } });
  await click("候选 2");
  expect(screen.getByLabelText("访问码")).toBeTruthy();
  await upload(1000, 500, jpeg("b.jpg"));
  expect(screen.queryByLabelText("访问码")).toBeNull();
  expect(calls).toHaveLength(2);
  expect(calls.some(({ url }) => url.includes("//choose"))).toBe(false);
});

it("同一张图改框后，旧结果不能切换候选或生成纹谱，直到当前框解纹成功", async () => {
  await open();
  await upload(4000, 2000);
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(button("生成纹谱").disabled).toBe(false);

  await click("矩形");
  expect(button("生成纹谱").disabled).toBe(true);
  expect(button("候选 2").disabled).toBe(true);
  expect(screen.getByText(/框选已改动/)).toBeTruthy();

  // 框太小：不发请求，旧结果仍不可用
  const svg = screen.getByLabelText("框选区域");
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 400, height: 200 }) as DOMRect;
  await act(async () => {
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(svg, { clientX: 11, clientY: 12 });
    fireEvent.pointerUp(svg);
  });
  await click("重新解纹");
  expect(calls).toHaveLength(1);
  expect(screen.getByRole("alert").textContent).toMatch(/太小/);
  expect(button("生成纹谱").disabled).toBe(true);

  // 有效框但解纹失败：仍不可用
  await act(async () => {
    fireEvent.pointerDown(svg, { clientX: 50, clientY: 20 });
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 150 });
    fireEvent.pointerUp(svg);
  });
  replies.push({ status: 503, body: { error: { code: "x", message: "忙" } } });
  await click("重新解纹");
  expect(button("生成纹谱").disabled).toBe(true);
  await click("候选 2");
  expect(calls).toHaveLength(2);

  // 当前框解纹成功后恢复，生成的设计记的是新框
  const rect = { ...base, id: "an_rect" };
  replies.push({ status: 200, body: rect });
  await click("重新解纹");
  expect(button("生成纹谱").disabled).toBe(false);
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.source.analysis?.id).toBe("an_rect");
});

it("改框即取消候选的访问码重试，切回整图也要重新解纹", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base }, { status: 401, body: {} });
  await click("开始解纹");
  await click("候选 2");
  expect(screen.getByLabelText("访问码")).toBeTruthy();
  await click("矩形");
  await click("整图");
  expect(screen.queryByLabelText("访问码")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("生成纹谱").disabled).toBe(true);
  expect(calls).toHaveLength(2);
});

it("解纹进行中锁住框选，返回的结果对应发请求时的框", async () => {
  await open();
  await upload(4000, 2000);
  await click("矩形");
  const svg = screen.getByLabelText("框选区域");
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 400, height: 200 }) as DOMRect;
  const before = document.querySelector(".az-coords")?.textContent;
  const late = deferred();
  replies.push({ status: 200, body: base, gate: late.gate });
  await click("开始解纹");
  await act(async () => {
    fireEvent.pointerDown(svg, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 150 });
    fireEvent.pointerUp(svg);
    fireEvent.keyDown(screen.getByRole("button", { name: /^右下角点/ }), {
      key: "ArrowLeft",
    });
  });
  expect(document.querySelector(".az-coords")?.textContent).toBe(before);
  await late.open();
  expect(button("生成纹谱").disabled).toBe(false);
});

it("访问码提交后立即收起表单，不能重复提交；迟到的鉴权失败才重新打开", async () => {
  await open();
  await upload();
  replies.push({ status: 401, body: { error: { code: "a", message: "m" } } });
  await click("开始解纹");

  const wrong = deferred();
  replies.push({
    status: 401,
    body: { error: { code: "a", message: "m" } },
    gate: wrong.gate,
  });
  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "wrong" },
  });
  const form = screen.getByLabelText("访问码").closest("form");
  if (!form) throw new Error("没有访问码表单");
  await act(async () => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(calls).toHaveLength(2);
  expect(screen.queryByLabelText("访问码")).toBeNull();

  await wrong.open();
  expect(sessionStorage.length).toBe(0);
  expect(screen.getByRole("alert").textContent).toBe("访问码不对，请重新输入");
  replies.push({ status: 200, body: base });
  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "right" },
  });
  await click("继续");
  expect(headers(2).get("X-Access-Code")).toBe("right");
  expect(sessionStorage.getItem("wenaissance:workbench:access-code")).toBe(
    "right",
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByLabelText("访问码")).toBeNull();
});

it("访问码重试遇到别的错误时退出访问码流程，只显示错误", async () => {
  await open();
  await upload();
  replies.push({ status: 401, body: { error: { code: "a", message: "m" } } });
  await click("开始解纹");
  replies.push({
    status: 429,
    body: { error: { code: "rate", message: "请求太频繁" } },
  });
  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "secret" },
  });
  await click("继续");
  expect(screen.getByRole("alert").textContent).toBe("请求太频繁");
  expect(screen.queryByLabelText("访问码")).toBeNull();
});

it("图片解码失败时提示换图，不卡在无法操作的状态", async () => {
  await open();
  await choosePicture(jpeg("broken.jpg"));
  const img = await until(() => screen.getByAltText("待解纹的图片"));
  await act(async () => {
    fireEvent.error(img);
  });
  expect(screen.getByRole("alert").textContent).toBe(
    "这张图片无法读取，请换一张",
  );
  expect(screen.queryByAltText("待解纹的图片")).toBeNull();
  expect(screen.queryByRole("button", { name: "开始解纹" })).toBeNull();
});

it("无法摆正照片时提示换图，不上传原件", async () => {
  await open();
  vi.mocked(api.prepare).mockRejectedValueOnce(new Error("无法摆正照片"));
  await choosePicture(jpeg("phone.jpg"));
  expect(screen.getByRole("alert").textContent).toMatch(/摆正/);
  expect(screen.queryByAltText("待解纹的图片")).toBeNull();
  expect(calls).toHaveLength(0);
});

it("只用键盘就能调整矩形和四点框选，提交的坐标跟着变", async () => {
  await open();
  await upload(4000, 2000);
  await click("矩形");
  const corner = screen.getByRole("button", { name: /^右下角点/ });
  expect(corner.getAttribute("tabindex")).toBe("0");
  await act(async () => {
    corner.focus();
    fireEvent.keyDown(corner, { key: "ArrowLeft", shiftKey: true });
  });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("button", { name: /^右下角点/ }), {
      key: "ArrowUp",
    });
  });
  // 步长为长边的 1/200 即 20 像素，Shift 乘 10
  expect(
    screen
      .getByRole("button", { name: /^右下角点/ })
      .getAttribute("aria-label"),
  ).toMatch(/x 3400，y 1780/);
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(JSON.parse(String(sent(0).get("roi")))).toEqual({
    type: "rect",
    points: [
      [400, 200],
      [3400, 200],
      [3400, 1780],
      [400, 1780],
    ],
  });

  await click("四点");
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("button", { name: /^左上角点/ }), {
      key: "ArrowRight",
    });
  });
  replies.push({ status: 200, body: base });
  await click("重新解纹");
  expect(JSON.parse(String(sent(1).get("roi"))).points[0]).toEqual([420, 200]);
});

it("配置 VITE_API_BASE 后请求和 /files/ 资源都发往视觉服务", async () => {
  vi.stubEnv("VITE_API_BASE", "https://vision.example/");
  await open();
  await upload();
  const remote = {
    ...base,
    cell: {
      ...base.cell,
      image: "/files/cells/an_met69767.png",
      evidence: "/files/cells/an_met69767-evidence.png",
    },
  };
  replies.push({ status: 200, body: remote });
  await click("开始解纹");
  expect(calls[0]?.url).toBe("https://vision.example/api/analyze");
  expect(
    screen
      .getByAltText<HTMLImageElement>("框选拉正后的工作图")
      .getAttribute("src"),
  ).toBe(`https://vision.example/files/work/${base.id}.png`);
  expect(screen.getByAltText("循环单元").getAttribute("src")).toBe(
    "https://vision.example/files/cells/an_met69767.png",
  );
  replies.push({ status: 200, body: { ...remote, chosen: 1 } });
  await click("候选 2");
  expect(calls[1]?.url).toBe(
    `https://vision.example/api/analyze/${base.id}/choose`,
  );
});

it("结果区：只有当前候选写实际叠加块数，有对称群时带置信度，没有晶格时不提网格", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  const items = [...document.querySelectorAll(".az-candidates li")].map(
    (li) => li.textContent ?? "",
  );
  expect(items[0]).toMatch(/20 块参与叠加/);
  expect(items[1]).toMatch(/预计约 40 块/);
  expect(screen.getByText(/推测对称群 p2（群置信度 0\.70）/)).toBeTruthy();
  expect(screen.getByText(/工作图上的网格/)).toBeTruthy();

  replies.push({
    status: 200,
    body: {
      ...base,
      composition: "rosette",
      lattices: [],
      chosen: null,
      cell: null,
    },
  });
  await click("重新解纹");
  expect(screen.queryByRole("alert")?.textContent ?? "").toBe("");
  expect(screen.getByText(/没有找到重复的晶格/)).toBeTruthy();
  expect(screen.queryByText(/工作图上的网格/)).toBeNull();
});

it("对称判别逐项列出操作得分和中心或轴，切换候选后更新，群名为空或无结果时如实说明", async () => {
  await open();
  await upload();
  replies.push({
    status: 200,
    body: {
      ...base,
      symmetry: {
        group: "pmg",
        confidence: 0.64,
        ops: [
          {
            type: "mirror",
            score: 0.71,
            axis: { point: [140, 50], dir: [1, 0] },
          },
          { type: "rot2", score: 0.83, center: [70, 100] },
          { type: "glide", score: 0.69, axis: { point: [70, 0], dir: [0, 2] } },
          {
            type: "mirror",
            score: 0.66,
            axis: { point: [10, 10], dir: [1, 1] },
          },
        ],
      },
    },
  });
  await click("开始解纹");
  const panel = () => {
    const el = document.querySelector<HTMLElement>(".az-symmetry");
    if (!el) throw new Error("没有对称判别面板");
    return el;
  };
  const rows = () =>
    [...panel().querySelectorAll("tbody tr")].map((tr) =>
      [...tr.children].map((c) => c.textContent),
    );
  expect(panel().querySelector(".az-group")?.textContent).toBe(
    "推测对称群 pmg · 群置信度 0.64",
  );
  expect(rows()).toEqual([
    ["2 次旋转", "0.83", "中心 (70, 100)"],
    ["镜像", "0.71", "轴过 (140, 50)，水平"],
    ["镜像", "0.66", "轴过 (10, 10)，与水平成 45°"],
    ["滑移", "0.69", "轴过 (70, 0)，竖直"],
  ]);
  expect(panel().querySelector("caption")?.textContent).toMatch(/4 项操作/);
  expect(panel().textContent).toMatch(/与晶格候选的得分无关/);
  // 晶格候选分另列，不和操作得分混在一起。
  expect(document.querySelector(".az-candidates li")?.textContent).toMatch(
    /候选得分 0\.86/,
  );

  replies.push({
    status: 200,
    body: {
      ...base,
      chosen: 1,
      symmetry: {
        group: null,
        confidence: 0.52,
        ops: [{ type: "rot2", score: 0.67, center: [35.4, 99.6] }],
      },
    },
  });
  await click("候选 2");
  expect(panel().querySelector(".az-group")?.textContent).toBe(
    "对称群判别不出来，不硬猜群名 · 群置信度 0.52",
  );
  expect(rows()).toEqual([["2 次旋转", "0.67", "中心 (35, 100)"]]);
  expect(screen.queryByText(/推测对称群 pmg/)).toBeNull();

  replies.push({
    status: 200,
    body: { ...base, symmetry: { group: null, confidence: 0, ops: [] } },
  });
  await click("重新解纹");
  expect(panel().querySelector("table")).toBeNull();
  expect(panel().textContent).toMatch(/没有通过检验的旋转、镜像或滑移操作/);

  replies.push({
    status: 200,
    body: {
      ...base,
      composition: "unknown",
      lattices: [],
      chosen: null,
      cell: null,
      symmetry: null,
    },
  });
  await click("重新解纹");
  expect(panel().textContent).toMatch(/没有晶格或团花结构，未做对称判别/);
});

it("纠正对称群：可撤销，换候选或重新解纹后恢复算法推测，生成纹谱时作为人工步骤写进设计", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  const select = () =>
    screen.getByRole<HTMLSelectElement>("combobox", { name: "纠正对称群" });
  const options = [...select().options].map((o) => o.value);
  expect(options[0]).toBe("");
  expect(select().options[0]?.textContent).toBe("沿用算法推测（p2）");
  // 280×200 的矩形单元：不提供与算法相同的 p2，也不提供正方或六角群。
  expect(options).toContain("pmg");
  expect(options).not.toContain("p2");
  expect(options).not.toContain("p4");
  expect(options).not.toContain("p6m");

  const correct = (group: string) =>
    act(async () => {
      fireEvent.change(select(), { target: { value: group } });
    });
  await correct("pmg");
  expect(
    screen.getByRole("status", { name: "对称群修订" }).textContent,
  ).toMatch(/人工修订：pmg。算法推测 p2 保留在解纹结果中/);
  expect(document.querySelector(".az-group")?.textContent).toMatch(
    /^算法推测 p2/,
  );
  await click("恢复算法推测");
  expect(select().value).toBe("");
  expect(screen.queryByText(/人工修订/)).toBeNull();

  await correct("pgg");
  replies.push({ status: 200, body: { ...base, chosen: 1 } });
  await click("候选 2");
  expect(select().value).toBe("");
  expect(screen.queryByText(/人工修订/)).toBeNull();

  await correct("pgg");
  replies.push({ status: 200, body: base });
  await click("重新解纹");
  expect(select().value).toBe("");

  await correct("pmm");
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.steps).toHaveLength(1);
  expect(design.steps[0]).toMatchObject({
    actor: "human",
    action: "纠正对称群",
    model: null,
  });
  expect(design.steps[0]?.note).toMatch(
    /算法推测 p2（群置信度 0\.70），人工改为 pmm/,
  );
  // 算法原判和草稿都不改：草稿仍是整块位图按 p1 平铺。
  expect(design.source.analysis?.symmetry?.group).toBe("p2");
  expect(design.wenpus.main).toEqual(base.wenpu_draft);
});

it("没有纠正时生成纹谱不写人工步骤；没有晶格也不是团花时不提供纠正", async () => {
  await open();
  await upload();
  replies.push({
    status: 200,
    body: {
      ...base,
      composition: "unknown",
      lattices: [],
      chosen: null,
      cell: null,
      symmetry: null,
    },
  });
  await click("开始解纹");
  expect(screen.queryByRole("combobox", { name: "纠正对称群" })).toBeNull();
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.steps).toEqual([]);
});

it("识纹前说明模型接收的范围，换框和单独解纹不会提交识纹请求", async () => {
  await open();
  await upload();
  const notice = () => {
    const id = button("开始识纹").getAttribute("aria-describedby");
    return id && document.getElementById(id)?.textContent;
  };
  expect(notice()).toContain("整张图片发送给第三方模型");
  await click("四点");
  expect(notice()).toContain("框选区域发送给第三方模型");
  expect(notice()).toContain("只做解纹不会调用模型");
  expect(calls).toHaveLength(0);
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(calls.map((c) => c.url)).toEqual(["/api/analyze"]);
});

it("能停止等待识纹，保留选区继续解纹，迟到的识纹响应不进入设计", async () => {
  await open();
  await upload();
  await click("矩形");
  const late = deferred();
  replies.push(
    { status: 200, body: sample, gate: late.gate },
    { status: 200, body: base },
  );
  await click("开始识纹");
  await click("停止等待");
  expect(calls[0]?.init.signal?.aborted).toBe(true);
  await click("开始解纹");
  expect(sent(1).get("roi")).toEqual(sent(0).get("roi"));
  await late.open();
  expect(screen.queryByText("识纹结果")).toBeNull();
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design = key && JSON.parse(localStorage.getItem(key) ?? "");
  expect(design.recognition).toBeNull();
  expect(design.steps).toEqual([]);
  expect(design.source.analysis.id).toBe(base.id);
});

it("主动识纹后核对引文、展示馆藏分布，核验过的知识卡随设计保存", async () => {
  sessionStorage.setItem("wenaissance:workbench:access-code", "session-code");
  await open();
  await upload();
  const entry = {
    version: "0.1",
    id: "dragon",
    name: "龙纹",
    aliases: [],
    category: "动物",
    definition: "核验测试定义",
    meaning: "已核验测试含义",
    combos: [],
    periods: ["测试流行年代"],
    carriers: [],
    structures: [],
    usage_hint: null,
    citations: ["测试引文"],
    examples: [],
    verified: { by: "测试", date: "2026-12-16", status: "verified" },
  };
  replies.push(
    {
      status: 200,
      body: {
        ...sample,
        kb_cards: ["dragon", "ruyi-cloud"],
        warnings: ["本次直接使用缓存结果"],
      },
    },
    {
      status: 200,
      body: [
        entry,
        {
          ...entry,
          id: "ruyi-cloud",
          name: "如意云纹",
          verified: { by: null, date: null, status: "draft" },
          meaning: "未核验的含义",
        },
      ],
    },
  );
  await click("开始识纹");
  expect(calls.map((c) => c.url)).toEqual(["/api/recognize", "/api/kb"]);
  expect(headers(0).get("X-Access-Code")).toBe("session-code");
  expect(headers(1).has("X-Access-Code")).toBe(false);
  expect(screen.getByText(/AI 生成 · example-vision-model/)).toBeTruthy();
  expect(screen.getByText(/本次直接使用缓存结果/)).toBeTruthy();
  expect(screen.getByText(/寓意（仅供参考）.*已核验测试含义/)).toBeTruthy();
  expect(screen.getByText(/3 件开放馆藏的相似度，仅供参考/)).toBeTruthy();
  expect(screen.getByText("测试引文")).toBeTruthy();
  expect(screen.getByText("待核验")).toBeTruthy();
  expect(document.body.textContent).not.toContain("未核验的含义");
  expect(document.body.textContent).not.toContain("测试流行年代");
  for (const { source } of sample.similar) {
    expect(screen.getByText(source.title).getAttribute("href")).toBe(
      source.url,
    );
    expect(screen.getByText(source.title).parentElement?.textContent).toContain(
      source.license,
    );
  }
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design = key && JSON.parse(localStorage.getItem(key) ?? "");
  expect(design.recognition).toMatchObject({
    kb_cards: ["dragon"],
    image: { id: base.image.id },
  });
  // 命中缓存：步骤时间和模型取原调用，备注写明未重新调用；导出数据与存储一致。
  expect(design.steps).toEqual([
    {
      at: sample.model.at,
      actor: "ai",
      action: "识纹",
      model: "example-vision-model",
      note: `母题候选 ${sample.motifs.map((m) => m.name).join("、")}；母题、是否在表内和判断依据为 AI 生成；本次命中缓存，沿用 ${sample.model.at} 调用模型的结果，未重新调用`,
    },
  ]);
  expect(exportDesign(design.id).steps).toEqual(design.steps);
});

it.each([
  [503, "llm_not_configured", "服务端没有配置模型接口", "当前未启用实时识纹"],
  [503, "upstream_unavailable", "识纹服务暂时不可用", "识纹服务暂时不可用"],
  [502, "llm_timeout", "模型接口超时", "模型接口超时"],
  [502, "llm_unreachable", "模型接口连不上", "模型接口连不上"],
] as const)(
  "识纹不可用时保留解纹入口 %s %s",
  async (status, code, message, hint) => {
    await open();
    await upload();
    replies.push(
      { status, body: { error: { code, message } } },
      { status: 200, body: base },
    );
    await click("开始识纹");
    expect(screen.getByRole("alert").textContent).toContain(hint);
    expect(screen.getByRole("alert").textContent).toContain("仍可直接解纹");
    await click("开始解纹");
    expect(button("生成纹谱").disabled).toBe(false);
  },
);

it("网关超时且没有返回错误详情时仍能使用已有的解纹结果", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: base }, { status: 504, body: null });
  await click("开始解纹");
  await click("开始识纹");
  expect(screen.getByRole("alert").textContent).toMatch(/超时.*仍可直接解纹/);
  expect(button("生成纹谱").disabled).toBe(false);
});

it("请求未连上服务时提示检查网络，恢复后可以直接解纹", async () => {
  await open();
  await upload();
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click("开始识纹");
  expect(screen.getByRole("alert").textContent).toContain("请检查网络");
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(button("生成纹谱").disabled).toBe(false);
});

it("重新识纹失败后不显示旧结果，生成的纹谱也不沿用旧识纹", async () => {
  await open();
  await upload();
  replies.push(
    { status: 200, body: base },
    { status: 200, body: { ...sample, out_of_taxonomy: true, kb_cards: [] } },
    {
      status: 503,
      body: { error: { code: "kb_invalid", message: "知识库未通过校验" } },
    },
  );
  await click("开始解纹");
  await click("开始识纹");
  expect(screen.getByText(/不在 24 类母题内/)).toBeTruthy();
  await click("重新识纹");
  expect(screen.getByRole("alert").textContent).toContain("知识库未通过校验");
  expect(screen.queryByText(/不在 24 类母题内/)).toBeNull();
  await click("生成纹谱");
  const key = localStorage.key(0);
  const design = key && JSON.parse(localStorage.getItem(key) ?? "");
  expect(design.recognition).toBeNull();
  expect(design.steps).toEqual([]);
});

it("重试识纹只记最后一次成功的结果，不重复写步骤", async () => {
  await open();
  await upload();
  const later = { ...sample.model, at: "2026-12-19T09:30:00Z" };
  replies.push(
    { status: 200, body: { ...sample, warnings: [] } },
    {
      status: 200,
      body: {
        ...sample,
        out_of_taxonomy: true,
        kb_cards: [],
        model: later,
        warnings: [],
      },
    },
    { status: 200, body: base },
  );
  await click("开始识纹");
  await click("重新识纹");
  await click("开始解纹");
  await click("生成纹谱");
  const first = localStorage.key(0);
  const design = first && JSON.parse(localStorage.getItem(first) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.steps).toHaveLength(1);
  expect(design.steps[0]).toMatchObject({
    at: later.at,
    actor: "ai",
    action: "识纹",
    model: later.name,
  });
  expect(design.steps[0]?.note).toMatch(
    /^模型判断不在 24 类母题内，表内相近参考 .+ 不算命中；.*本次实时调用模型$/,
  );
  expect(design.recognition?.out_of_taxonomy).toBe(true);
});

it("识纹后换图只解纹：新设计不带旧图的识纹和 AI 步骤", async () => {
  await open();
  await upload();
  replies.push({ status: 200, body: { ...sample, warnings: [] } });
  await click("开始识纹");
  expect(screen.getByText("识纹结果")).toBeTruthy();
  await upload(4000, 2722, jpeg("other.jpg"));
  expect(screen.queryByText("识纹结果")).toBeNull();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  await click("生成纹谱");
  const key = localStorage.key(0);
  const plain = key && JSON.parse(localStorage.getItem(key) ?? "");
  expect(plain.recognition).toBeNull();
  expect(plain.steps).toEqual([]);
});

it("表外识纹不请求知识卡，重新框选后清空结果，识纹失败不影响解纹", async () => {
  await open();
  await upload();
  replies.push({
    status: 200,
    body: { ...sample, out_of_taxonomy: true, kb_cards: [] },
  });
  await click("开始识纹");
  expect(screen.getByText(/不在 24 类母题内/)).toBeTruthy();
  expect(calls).toHaveLength(1);
  await click("矩形");
  expect(screen.queryByText("识纹结果")).toBeNull();
  await click("整图");
  replies.push({ status: 200, body: base }, { status: 200, body: {} });
  await click("开始解纹");
  await click("开始识纹");
  expect(screen.getByRole("alert").textContent).toContain("识纹结果不符合契约");
  expect(button("生成纹谱").disabled).toBe(false);
});

it("X 光按工作图坐标绘制单元和对称，逐步查看后可重播，切候选后回到起点", async () => {
  await open();
  await upload();
  const quad = [
    [2, 3],
    [42, 3],
    [42, 33],
    [2, 33],
  ];
  const axis = { point: [40, 40], dir: [0, 1] };
  const ops = [
    { type: "rot2", center: [42, 51], score: 0.8 },
    { type: "mirror", axis, score: 0.7 },
    { type: "glide", axis, score: 0.6 },
  ];
  replies.push({
    status: 200,
    body: {
      ...base,
      cell: { ...base.cell, quad },
      symmetry: { ...base.symmetry, ops },
    },
  });
  await click("开始解纹");
  await click("播放 X 光");
  expect(document.querySelector(".az-outline")).toBeTruthy();
  await click("暂停");
  expect(
    document.querySelector(".az-playback")?.getAttribute("data-paused"),
  ).toBe("true");
  await click("继续播放");
  await click("下一步");
  expect(document.querySelector(".az-scan line")).toBeTruthy();
  await click("下一步");
  for (const layer of [".az-scan", ".az-lattice"]) {
    expect(
      document.querySelector(`${layer} line[x1="2"][x2="2"]`),
    ).toBeTruthy();
    expect(
      document.querySelector(`${layer} line[y1="3"][y2="3"]`),
    ).toBeTruthy();
  }
  expect(document.querySelector(".az-highlight")?.getAttribute("points")).toBe(
    "2,3 42,3 42,33 2,33",
  );
  await click("下一步");
  expect(document.querySelector(".az-marks circle")?.getAttribute("cx")).toBe(
    "42",
  );
  expect(
    document.querySelectorAll(".az-marks line[stroke-dasharray]"),
  ).toHaveLength(1);
  await click("下一步");
  expect(screen.getByLabelText("循环单元平铺预览")).toBeTruthy();
  await click("下一步");
  expect(document.querySelectorAll(".az-fan li")).toHaveLength(
    base.palette.length,
  );
  await click("下一步");
  expect(
    screen.getByLabelText("纹谱草稿文本").textContent?.length,
  ).toBeGreaterThan(10);
  await click("重播");
  expect(document.querySelector(".az-outline")).toBeTruthy();
  replies.push({ status: 200, body: { ...base, chosen: 1 } });
  await click("候选 2");
  expect(screen.queryByAltText("X 光工作图")).toBeNull();
});

it("减少动态效果时手动前进，缺少单元和对称时仍能读到纹谱", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  await open();
  await upload();
  replies.push({
    status: 200,
    body: {
      ...base,
      composition: "rosette",
      lattices: [],
      chosen: null,
      cell: null,
      symmetry: null,
    },
  });
  await click("开始解纹");
  await click("播放 X 光");
  expect(button("继续播放")).toBeTruthy();
  await click("下一步");
  await click("下一步");
  expect(screen.getByText(/未提取到循环单元/)).toBeTruthy();
  await click("下一步");
  expect(screen.getByText(/未检出可靠/)).toBeTruthy();
  await click("跳到纹谱");
  expect(screen.getByLabelText("纹谱草稿文本")).toBeTruthy();
  await click("收起 X 光");
  expect(screen.queryByAltText("X 光工作图")).toBeNull();
});

function gallery() {
  return Array.from({ length: 5 }, (_, i) => ({
    image: `/files/curated/${i + 1}.jpg`,
    source: {
      id: `met:${i + 1}`,
      title: `馆藏样本 ${i + 1}`,
      license: "CC0",
      url: `https://www.metmuseum.org/art/collection/search/${i + 1}`,
    },
    roi: {
      type: i === 3 ? "quad" : "rect",
      points: [
        [12, 14],
        [300, 14],
        [300, 250],
        [12, 250],
      ],
    },
  }));
}

it("精选图保留原字节、四点选区和出处，换普通上传时清除出处", async () => {
  sessionStorage.setItem("wenaissance:workbench:access-code", "session-code");
  await open();
  const samples = gallery();
  replies.push(
    { status: 200, body: samples },
    { status: 200, body: "original" },
    { status: 200, body: sample },
    { status: 200, body: base },
  );
  await click("试用精选图");
  await click(/载入精选图 4/);
  const img = await until(() =>
    screen.getByAltText<HTMLImageElement>("待解纹的图片"),
  );
  Object.defineProperty(img, "naturalWidth", { value: 500 });
  Object.defineProperty(img, "naturalHeight", { value: 400 });
  await act(async () => {
    fireEvent.load(img);
  });
  expect(api.prepare).not.toHaveBeenCalled();
  expect(button("四点").getAttribute("aria-pressed")).toBe("true");
  expect(calls[1]?.url).toBe("/files/curated/4.jpg");
  expect(headers(0).has("X-Access-Code")).toBe(false);
  expect(headers(1).has("X-Access-Code")).toBe(false);
  await click("开始识纹");
  await click("开始解纹");
  for (const index of [2, 3]) {
    expect(headers(index).get("X-Access-Code")).toBe("session-code");
    expect(JSON.parse(String(sent(index).get("source")))).toEqual(
      samples[3]?.source,
    );
    expect(JSON.parse(String(sent(index).get("roi")))).toEqual(samples[3]?.roi);
  }
  await upload();
  replies.push({ status: 200, body: base });
  await click("开始解纹");
  expect(sent(4).get("source")).toBeNull();
  expect(sent(4).get("roi")).toBeNull();
});

it("精选清单不允许站外图片，清单异常仍能正常上传", async () => {
  await open();
  const samples = gallery();
  replies.push({
    status: 200,
    body: samples.map((s, i) =>
      i === 0 ? { ...s, image: "https://example.org/a.jpg" } : s,
    ),
  });
  await click("试用精选图");
  expect(screen.getByText(/暂时没有可用的精选图/)).toBeTruthy();
  expect(calls).toHaveLength(1);
  await upload();
  expect(button("开始解纹").disabled).toBe(false);
});
