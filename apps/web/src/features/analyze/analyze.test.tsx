// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { validateAnalysis, validateDesign } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import { Shell } from "../../app/shell";

if (!validateAnalysis(fixture)) throw new Error("示例解纹结果不合契约");
const base = fixture;
type Reply = { status: number; body: unknown };
let replies: Reply[];
let calls: { url: string; init: RequestInit }[];
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom 没有 PointerEvent，拖框测试要带坐标。
  if (typeof PointerEvent === "undefined")
    vi.stubGlobal("PointerEvent", MouseEvent);
  replies = [];
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const reply = replies.shift();
      if (!reply) throw new Error(`没有准备 ${url} 的回复`);
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  URL.createObjectURL = () => "blob:upload";
  URL.revokeObjectURL = () => {};
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function open(path = "/analyze") {
  await act(() =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Shell />
      </MemoryRouter>,
    ),
  );
}

async function upload(width = 4000, height = 2722) {
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "met.jpg", {
    type: "image/jpeg",
  });
  await act(async () => {
    fireEvent.change(screen.getByLabelText("选择图片"), {
      target: { files: [file] },
    });
  });
  const img = screen.getByAltText<HTMLImageElement>("待解纹的图片");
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
  replies.push({ status: 200, body: base });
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
  expect(screen.getAllByText("暂无色名").length).toBe(base.palette.length);
  const first = screen.getByRole("button", { name: "候选 1" });
  expect(first.getAttribute("aria-pressed")).toBe("true");

  replies.push({ status: 200, body: { ...base, chosen: 1 } });
  await click("候选 2");
  expect(calls[1]?.url).toBe(`/api/analyze/${base.id}/choose`);
  expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ index: 1 });
  expect(
    screen.getByRole("button", { name: "候选 2" }).getAttribute("aria-pressed"),
  ).toBe("true");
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

  replies.push({ status: 200, body: base });
  fireEvent.change(screen.getByLabelText("访问码"), {
    target: { value: "secret" },
  });
  await click("继续");
  expect(headers(1).get("X-Access-Code")).toBe("secret");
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

  const key = localStorage.key(0);
  const design: unknown = key && JSON.parse(localStorage.getItem(key) ?? "");
  if (!validateDesign(design)) throw new Error("存下的设计不合契约");
  expect(design.wenpus.main).toEqual(base.wenpu_draft);
  expect(design.source.analysis?.id).toBe(base.id);
  expect(design.source.refs).toEqual(base.wenpu_draft.sources);
  expect(screen.queryByRole("heading", { name: "识纹与解纹" })).toBeNull();
});
