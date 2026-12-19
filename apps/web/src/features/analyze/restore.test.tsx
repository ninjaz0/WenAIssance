// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { type Analysis, validateAnalysis } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import AnalyzePage from "./analyze";
import * as api from "./api";

if (!validateAnalysis(fixture)) throw new Error("示例解纹结果不合契约");
const analysis: Analysis = {
  ...fixture,
  image: { ...fixture.image, width: 32, height: 16 },
  cell: { ...fixture.cell, width: 2, height: 2 },
};
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 1L1 0"/></svg>';
const result = {
  cell: png,
  evidence: png,
  line: svg,
  color: svg,
  counts: btoa(
    String.fromCharCode(0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 2, 0, 0, 0),
  ),
};
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
let root: Root;
const pixels = new Uint8ClampedArray(32 * 16 * 4);
const context = {
  globalCompositeOperation: "source-over",
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  fill: vi.fn(),
  arc: vi.fn((x: number, y: number) => {
    pixels[4 * (Math.floor(y) * 32 + Math.floor(x)) + 3] =
      context.globalCompositeOperation === "destination-out" ? 0 : 255;
  }),
  getImageData: () => ({ data: pixels }),
  clearRect: vi.fn(() => pixels.fill(0)),
};

beforeEach(() => {
  pixels.fill(0);
  fetchMock.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("VITE_API_BASE", "https://vision.invalid/");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(api, "prepare").mockImplementation(async (file) => file);
  vi.spyOn(api, "analyze").mockResolvedValue(analysis);
  vi.spyOn(api, "choose").mockResolvedValue({ ...analysis, chosen: 1 });
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) =>
  act(async () => {
    fireEvent.click(button(name));
  });

async function load(alt: string) {
  const image = screen.getByAltText<HTMLImageElement>(alt);
  Object.defineProperties(image, {
    naturalWidth: { value: 32 },
    naturalHeight: { value: 16 },
  });
  await act(async () => {
    fireEvent.load(image);
  });
  return image;
}

async function open() {
  await act(() =>
    root.render(
      <MemoryRouter>
        <AnalyzePage />
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    fireEvent.change(screen.getByLabelText("选择图片"), {
      target: {
        files: [new File(["image"], "sample.jpg", { type: "image/jpeg" })],
      },
    });
  });
  await load("待解纹的图片");
  await click("开始解纹");
}

async function editor() {
  await act(async () => {
    fireEvent.click(screen.getByText("残片复原 · 可选"));
  });
  const image = await load("残片复原工作图");
  expect(image.src).toBe(
    `https://vision.invalid/files/work/${analysis.id}.png`,
  );
  const canvas = screen.getByLabelText<HTMLCanvasElement>("在工作图上标记破损");
  canvas.getBoundingClientRect = () =>
    ({ left: 40, top: 20, width: 128, height: 32 }) as DOMRect;
  return canvas;
}
async function mark(canvas: HTMLCanvasElement) {
  await act(async () => {
    fireEvent.pointerDown(canvas, { clientX: 60, clientY: 28 });
    fireEvent.pointerMove(canvas, { clientX: 72, clientY: 30 });
    fireEvent.pointerUp(canvas);
  });
}

it("按两轴实际缩放涂抹，只发候选和掩膜，可下载四图并查看精确计数，改动后清除旧结果", async () => {
  await open();
  const canvas = await editor();
  expect(button("复原残片").disabled).toBe(true);
  await mark(canvas);
  expect(context.arc).toHaveBeenCalledWith(5.5, 4.5, 1, 0, Math.PI * 2);
  expect(context.lineTo).toHaveBeenCalledWith(8.5, 5.5);
  fetchMock.mockResolvedValueOnce(response(result));
  await click("复原残片");
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://vision.invalid/api/restore");
  expect(init?.method).toBe("POST");
  const mask = new Uint8Array(64);
  mask[16] = 4;
  expect(JSON.parse(String(init?.body))).toEqual({
    analysis_id: analysis.id,
    chosen: 0,
    mask: btoa(String.fromCharCode(...mask)),
  });
  expect(screen.getByText(/1 个像素没有观测/).textContent).toContain("斜线");
  for (const label of ["复原循环单元", "复原证据图", "复原线稿", "复原色稿"]) {
    const a = screen.getByRole<HTMLAnchorElement>("link", {
      name: `下载${label}`,
    });
    expect(a.download).toMatch(/\.(png|svg)$/);
    expect(a.href).toMatch(/^data:image\//);
  }
  const evidence = screen.getByAltText("复原证据图");
  evidence.getBoundingClientRect = () =>
    ({ left: 10, top: 10, width: 60, height: 60 }) as DOMRect;
  await act(async () => {
    fireEvent.pointerDown(evidence, { clientX: 12, clientY: 55 });
  });
  expect(screen.getByText("（0, 1）有 257 处实物支持")).toBeTruthy();
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  await click("下载逐像素证据数 CSV");
  expect(download).toHaveBeenCalledOnce();
  await click("擦除标记");
  await mark(canvas);
  expect(context.globalCompositeOperation).toBe("destination-out");
  expect(screen.queryByAltText("复原线稿")).toBeNull();
  await click("复原残片");
  expect(screen.getByRole("alert").textContent).toMatch(/先.*涂抹/);
  expect(fetchMock).toHaveBeenCalledOnce();
  await click("清空标记");
  expect(context.clearRect).toHaveBeenCalledWith(0, 0, 32, 16);
  expect(button("复原残片").disabled).toBe(true);
});

it("访问码重试保留标记，零证据给出提示，切换候选清空结果和标记", async () => {
  await open();
  await mark(await editor());
  fetchMock
    .mockResolvedValueOnce(response({ error: { message: "需要访问码" } }, 401))
    .mockResolvedValueOnce(
      response({ ...result, counts: btoa("\0".repeat(16)) }),
    );
  await click("复原残片");
  fireEvent.change(screen.getByLabelText("复原访问码"), {
    target: { value: "test-code" },
  });
  await click("重试复原");
  expect(fetchMock.mock.calls[1][1]?.body).toBe(
    fetchMock.mock.calls[0][1]?.body,
  );
  expect(
    new Headers(fetchMock.mock.calls[1][1]?.headers).get("X-Access-Code"),
  ).toBe("test-code");
  expect(screen.getByText(/没有可用的实物证据/)).toBeTruthy();
  await click("候选 2");
  await editor();
  expect(button("复原残片").disabled).toBe(true);
  expect(screen.queryByAltText("复原色稿")).toBeNull();
  expect(screen.queryByText(/没有可用的实物证据/)).toBeNull();
  await click("矩形");
  expect(screen.queryByText("残片复原 · 可选")).toBeNull();
});

it("工作图失效或回复不完整时提示错误，保留生成纹谱入口", async () => {
  await open();
  await mark(await editor());
  fetchMock
    .mockResolvedValueOnce(response({ error: { message: "请重新解纹" } }, 410))
    .mockResolvedValueOnce(response({ ...result, counts: "invalid" }));
  await click("复原残片");
  expect(screen.getByRole("alert").textContent).toMatch(/重新解纹/);
  await click("复原残片");
  expect(screen.getByRole("alert").textContent).toMatch(/结果不完整/);
  expect(button("生成纹谱").disabled).toBe(false);
});

it("候选切换会中止复原，旧回复迟到也不能污染新候选", async () => {
  await open();
  await mark(await editor());
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(
    new Promise<Response>((done) => {
      resolve = done;
    }),
  );
  await click("复原残片");
  expect(screen.getByText(/正在叠加实物证据/)).toBeTruthy();
  await click("候选 2");
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await editor();
  await act(async () => resolve(response(result)));
  expect(screen.queryByAltText("复原色稿")).toBeNull();
});
