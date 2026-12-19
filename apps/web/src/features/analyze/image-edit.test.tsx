// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { validateAnalysis } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../../contracts/fixtures/analysis/met-69767.json";
import AnalyzePage from "./analyze";
import * as api from "./api";

if (!validateAnalysis(fixture)) throw new Error("解纹示例不合契约");
const options = { model: "gpt-image-2.6-flare", group: "p2" };
const image = "data:image/svg+xml;base64,PHN2Zy8+";
const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const fetchMock = vi.fn<typeof fetch>();
const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(button(name));
  });
const entry = /可选功能 · AI 清稿与面料质感/;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(api, "prepare").mockImplementation(async (file) => file);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  URL.createObjectURL = () => "blob:local";
  URL.revokeObjectURL = () => {};
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() =>
    root.render(
      <MemoryRouter>
        <AnalyzePage />
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    fireEvent.change(screen.getByLabelText("选择图片"), {
      target: { files: [new File(["original"], "photo.jpg")] },
    });
  });
  const preview = screen.getByAltText("待解纹的图片");
  Object.defineProperties(preview, {
    naturalWidth: { value: 400 },
    naturalHeight: { value: 300 },
  });
  await act(async () => {
    fireEvent.load(preview);
  });
  fetchMock.mockResolvedValueOnce(reply(fixture));
  await click("开始解纹");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockReset();
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("展开和切模式不消耗额度，逐次确认只传所选编号，标明 AI 来源并分别下载", async () => {
  fetchMock.mockResolvedValueOnce(reply(options));
  await click(entry);
  expect(screen.getByText(/第三方 OpenAI/).textContent).toContain(
    options.model,
  );
  await click("面料质感");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/image/options/${fixture.id}`,
    expect.objectContaining({ method: "GET" }),
  );
  for (const [mode, name] of [
    ["fabric", "面料质感"],
    ["cleanup", "清稿"],
  ] as const) {
    await click(name);
    fetchMock.mockResolvedValueOnce(reply({ ...options, mode, image }));
    await click(`同意发送并生成${name}图`);
    const [path, init] = fetchMock.mock.lastCall ?? [];
    expect(path).toBe("/api/image/edit");
    expect(JSON.parse(String(init?.body))).toEqual({
      analysis_id: fixture.id,
      mode,
      model: options.model,
      consent: true,
    });
    expect(
      screen.getByText(`AI 生成 · ${name} · ${options.model}`),
    ).toBeTruthy();
    const link = screen.getByRole<HTMLAnchorElement>("link", {
      name: `下载${name}效果图（SVG）`,
    });
    expect(link.download).toBe(`ai-${mode}-${fixture.id}.svg`);
    expect(link.href).toBe(image);
  }
  await click("面料质感");
  expect(screen.getByAltText("AI 生成的面料质感效果图")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(button("生成纹谱").disabled).toBe(false);
});

it("配置缺失或额度用尽时保留主流程，访问码验证后需要再次点击", async () => {
  fetchMock.mockResolvedValueOnce(
    reply({ error: { message: "请设置 IMAGE_API_KEY" } }, 503),
  );
  await click(entry);
  expect(screen.getByRole("alert").textContent).toContain("IMAGE_API_KEY");
  expect(screen.queryByText(/同意发送/)).toBeNull();
  expect(button("生成纹谱").disabled).toBe(false);
  await click(/收起 · AI/);
  fetchMock
    .mockResolvedValueOnce(reply(options))
    .mockResolvedValueOnce(reply({}, 401));
  await click(entry);
  const consent = "同意发送并生成清稿图";
  await click(consent);
  expect(button(consent).disabled).toBe(true);
  await act(async () => {
    fireEvent.change(screen.getByLabelText("访问码"), {
      target: { value: "test-code" },
    });
  });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  fetchMock.mockResolvedValueOnce(
    reply({ error: { message: "额度已用完" } }, 429),
  );
  await click(consent);
  expect(
    new Headers(fetchMock.mock.lastCall?.[1]?.headers).get("X-Access-Code"),
  ).toBe("test-code");
  expect(screen.getByRole("alert").textContent).toContain("额度已用完");
  expect(button("生成纹谱").disabled).toBe(false);
});

it("切换候选取消等待，丢弃旧图；改框后关闭旧入口", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  fetchMock.mockResolvedValueOnce(reply(options)).mockReturnValueOnce(pending);
  await click(entry);
  await click("同意发送并生成清稿图");
  const signal = fetchMock.mock.lastCall?.[1]?.signal;
  expect(button("同意发送并生成清稿图").disabled).toBe(true);
  expect(button("生成纹谱").disabled).toBe(false);
  fetchMock.mockResolvedValueOnce(
    reply({ ...fixture, chosen: 1, id: "an_second" }),
  );
  await click("候选 2");
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(reply({ ...options, mode: "cleanup", image })));
  fetchMock.mockResolvedValueOnce(reply(options));
  await click(entry);
  expect(fetchMock.mock.lastCall?.[0]).toBe("/api/image/options/an_second");
  expect(screen.queryByAltText("AI 生成的清稿效果图")).toBeNull();
  await click("矩形");
  expect(screen.queryByText(/AI 清稿与面料质感/)).toBeNull();
});
