// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/dom";
import { validateDesign } from "@wenaissance/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  choice,
  draft,
  longevity,
  wedding,
} from "../../../../../packages/agent/src/__tests__/wish-fixtures";
import { check } from "../../../../../packages/wenpu/src/index";
import { exportDesign } from "../../app/design-store";
import { Shell } from "../../app/shell";
import * as limits from "./complexity";

const request = vi.fn<typeof globalThis.fetch>();
const wish = "祝外婆长寿安康";
let root: Root;
let path: string;

function Location() {
  path = useLocation().pathname;
  return null;
}

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) =>
  act(async () => {
    fireEvent.click(button(name));
  });
const field = () => screen.getByLabelText<HTMLInputElement>("祝愿或场合");
const post = () =>
  act(async () => {
    const form = field().form;
    if (!form) throw Error("缺少生成表单");
    form.requestSubmit();
  });

function stored() {
  expect(localStorage.length).toBe(1);
  const key = localStorage.key(0);
  const value: unknown = JSON.parse(localStorage.getItem(key ?? "") ?? "null");
  if (!validateDesign(value)) throw Error("设计未通过校验");
  expect(path).toBe(`/workbench/${value.id}`);
  expect(exportDesign(value.id)).toEqual(value);
  return value;
}

function model(motifs: unknown[], repeatMm = 160) {
  return Response.json({
    model: "mock-model",
    choices: [{ message: { content: JSON.stringify({ motifs, repeatMm }) } }],
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(() =>
    root.render(
      <MemoryRouter initialEntries={["/workbench/demo"]}>
        <Location />
        <Shell />
      </MemoryRouter>,
    ),
  );
  await act(() => vi.dynamicImportSettled());
});

async function openWish(kb: unknown = [longevity]) {
  request.mockResolvedValueOnce(Response.json(kb));
  await click("以意生纹");
  expect(request.mock.lastCall?.[0]).toBe("/api/kb");
  expect(request.mock.lastCall?.[1]?.headers).toBeUndefined();
  request.mockClear();
}

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("键盘表单走同源代理，修复后进入新设计并展示原文、链接、理由和各轮诊断", async () => {
  const original = exportDesign("demo");
  const entry = { ...longevity, usage_hint: "测试核验提示" };
  await openWish([draft, entry]);
  request
    .mockResolvedValueOnce(Response.json([draft, entry]))
    .mockResolvedValueOnce(model([choice(entry)], 150))
    .mockResolvedValueOnce(model([choice(entry)]));
  expect(document.activeElement).toBe(field());
  expect(button("生成新设计").disabled).toBe(true);
  await act(() => {
    fireEvent.change(field(), { target: { value: `  ${wish}  ` } });
    fireEvent.change(screen.getByLabelText("访问码（选填）"), {
      target: { value: "test-code" },
    });
  });
  await post();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/kb",
    "/api/llm/chat",
    "/api/llm/chat",
  ]);
  expect(request.mock.calls[0][1]?.headers).toBeUndefined();
  for (const [, init] of request.mock.calls.slice(1)) {
    expect(init).toMatchObject({
      method: "POST",
      headers: { "X-Access-Code": "test-code" },
    });
    expect(init?.body).not.toContain("test-code");
    expect(init?.body).not.toContain(draft.name);
  }
  expect(request.mock.calls[2][1]?.body).toContain("C002");
  const design = stored();
  expect(design.name).toBe(`以意生纹 · ${wish}`);
  expect(JSON.stringify(design)).not.toContain("test-code");
  expect(design.wenpus.main.provenance.ai).toMatchObject([
    { model: "mock-model", note: expect.stringContaining(entry.id) },
  ]);
  expect(check(design.wenpus.main).filter((d) => d.level === "error")).toEqual(
    [],
  );
  expect(exportDesign("demo")).toEqual(original);
  const evidence = within(screen.getByRole("region", { name: "选纹依据" }));
  expect(evidence.getByText(/AI 生成/)).toBe(document.activeElement);
  expect(evidence.getByText(/中心团花、边饰、地纹 · 寿字纹/)).toBeTruthy();
  expect(evidence.getByText(/祝愿与条目寓意/)).toBeTruthy();
  expect(evidence.getByText(`条目原文「${entry.meaning}」`)).toBeTruthy();
  const link = within(evidence.getByRole("article")).getByRole("link", {
    name: entry.citations[0],
  });
  expect(link.getAttribute("href")).toBe(entry.citations[0]);
  expect(link.getAttribute("rel")).toContain("noreferrer");
  const log = evidence.getByRole("list", { name: "生成诊断" });
  expect(within(log).getAllByText("使用提示出处")).toHaveLength(2);
  expect(log.textContent).toContain(entry.citations[1]);
  for (const text of [
    "第 1 轮",
    "C002",
    "建议值 160",
    "第 2 轮",
    "K003",
    "测试核验提示",
  ])
    expect(log.textContent).toContain(text);
  expect(log.textContent).not.toContain(draft.usage_hint);
  expect(screen.getByRole("heading", { name: "无缝预览" })).toBeTruthy();
});

it.each([
  ["全是草稿", [draft], "知识库暂无已核验条目"],
  ["无可用图形", [{ ...longevity, id: "dragon" }], "暂无可绘制"],
  ["知识库格式错误", [{ id: "broken" }], "未通过校验"],
])(
  "%s 时直接说明原因，重新读取后只推荐当前可用的示例",
  async (_, kb, message) => {
    request.mockResolvedValueOnce(Response.json(kb));
    await click("以意生纹");
    expect(screen.getByText(new RegExp(message))).toBeTruthy();
    expect(screen.queryByLabelText("祝愿或场合")).toBeNull();
    expect(screen.queryByRole("button", { name: "生成新设计" })).toBeNull();
    expect(document.body.textContent).not.toContain(draft.name);
    request.mockResolvedValueOnce(Response.json([wedding]));
    await click("重新读取知识库");
    expect(button("新婚")).toBeTruthy();
    expect(screen.queryByRole("button", { name: wish })).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "/api/kb",
      "/api/kb",
    ]);
    expect(localStorage.length).toBe(0);
  },
);

it("检查母题时先不显示表单，收起后忽略迟到的响应，服务故障可重试", async () => {
  let respond!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      respond = resolve;
    }),
  );
  await click("以意生纹");
  expect(screen.getByText("正在检查可用母题…")).toBeTruthy();
  expect(screen.queryByLabelText("祝愿或场合")).toBeNull();
  await click("以意生纹");
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  request.mockResolvedValueOnce(new Response("调试信息", { status: 503 }));
  await click("以意生纹");
  await act(async () => respond(Response.json([longevity])));
  expect(screen.getByText(/知识库暂不可用/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("调试信息");
  request.mockResolvedValueOnce(Response.json([longevity]));
  await click("重新读取知识库");
  expect(field()).toBe(document.activeElement);
});

it("无匹配项时保留输入，不发出模型请求也不落盘", async () => {
  await openWish();
  request.mockResolvedValueOnce(Response.json([wedding]));
  await click(wish);
  await click("生成新设计");
  expect(screen.getByRole("alert").textContent).toContain("没有找到");
  expect(field().value).toBe(wish);
  expect(button("新婚")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain(draft.name);
  expect(localStorage.length).toBe(0);
  expect(path).toBe("/workbench/demo");
});

it("正式提交前撤回核验，停止生成，恢复条目后可用原祝愿重试", async () => {
  await openWish();
  await click(wish);
  request.mockResolvedValueOnce(Response.json([draft]));
  await post();
  expect(screen.getByText(/暂无已核验/)).toBeTruthy();
  expect(screen.queryByLabelText("祝愿或场合")).toBeNull();
  expect(localStorage.length).toBe(0);
  expect(request.mock.calls.map(([url]) => url)).toEqual(["/api/kb"]);
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(model([choice(longevity)]));
  await click("重新读取知识库");
  expect(field().value).toBe(wish);
  await post();
  expect(stored().name).toBe(`以意生纹 · ${wish}`);
});

it("工作台在展开前拦截超限配方，显示原因且不重试、不落盘", async () => {
  await openWish();
  const warning = "预计展开或裁切副本过多";
  const { complexity } = limits;
  vi.spyOn(limits, "complexity").mockImplementation((w) => {
    const size = complexity(w);
    return w.motifs[longevity.id] ? { ...size, warning } : size;
  });
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(model([choice(longevity)]));
  await click(wish);
  await post();
  expect(screen.getByRole("alert").textContent).toContain(warning);
  expect(screen.getByRole("list", { name: "生成诊断" }).textContent).toContain(
    warning,
  );
  expect(request).toHaveBeenCalledTimes(2);
  expect(localStorage.length).toBe(0);
  expect(path).toBe("/workbench/demo");
});

it("生纹和改纹不会同时请求模型，切换时保留改纹草稿", async () => {
  await openWish();
  const tab = () =>
    screen.getByRole<HTMLButtonElement>("tab", { name: "AI 对话" });
  expect(tab().disabled).toBe(true);
  await click("以意生纹");
  await act(() => {
    fireEvent.click(tab());
  });
  const instruction = screen.getByLabelText<HTMLTextAreaElement>("改纹指令");
  await act(() => {
    fireEvent.change(instruction, { target: { value: "改成朱砂红" } });
  });
  await openWish();
  expect(tab().disabled).toBe(true);
  await click("以意生纹");
  await act(() => {
    fireEvent.click(tab());
  });
  expect(instruction.value).toBe("改成朱砂红");
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  request.mockResolvedValueOnce(Response.json([])).mockReturnValueOnce(pending);
  await click("发送");
  expect(button("以意生纹").disabled).toBe(true);
  const ops = [{ op: "set_color", color: "ink", hex: "#A33824" }];
  await act(async () =>
    respond(
      Response.json({
        model: "mock-chat",
        choices: [{ message: { content: JSON.stringify({ ops }) } }],
      }),
    ),
  );
  expect(button("以意生纹").disabled).toBe(true);
  await click("放弃");
  expect(button("以意生纹").disabled).toBe(false);
});

it("开发演示也拒绝草稿，用获准的首条候选完成两轮而不请求模型", async () => {
  await openWish([wedding]);
  request
    .mockResolvedValueOnce(Response.json([draft]))
    .mockResolvedValueOnce(Response.json([wedding]))
    .mockResolvedValueOnce(Response.json([wedding]));
  await act(() => {
    fireEvent.click(screen.getByRole("checkbox", { name: "脚本化模型" }));
  });
  await click("新婚");
  await click("生成新设计");
  expect(screen.getByText(/暂无已核验/)).toBeTruthy();
  await click("重新读取知识库");
  expect(field().value).toBe("新婚");
  await click("生成新设计");
  await act(() => vi.dynamicImportSettled());
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/kb",
    "/api/kb",
    "/api/kb",
  ]);
  expect(stored().wenpus.main.provenance.ai[0].model).toBe("demo-wish");
  expect(screen.getByRole("list", { name: "生成诊断" }).textContent).toContain(
    "C002",
  );
});

it("生成新设计遇到网关限流时提示稍后重试", async () => {
  await openWish();
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: "rate_limited", message: "test" } },
        { status: 429 },
      ),
    );
  await click(wish);
  await click("生成新设计");
  expect(screen.getByRole("alert").textContent).toContain("请求过于频繁");
  expect(localStorage.length).toBe(0);
});

it("伪造引文连续四轮均被拒绝，界面不展示伪造内容", async () => {
  await openWish();
  request.mockResolvedValueOnce(Response.json([longevity]));
  for (let i = 0; i < 4; i++)
    request.mockResolvedValueOnce(
      model([{ ...choice(longevity), quote: "无依据的伪造内容" }]),
    );
  await click(wish);
  await click("生成新设计");
  expect(request).toHaveBeenCalledTimes(5);
  const error = screen.getByRole("alert").textContent;
  expect(error).toContain("回滚");
  expect(error).toContain("第 4 轮");
  expect(error).toContain("原文或出处");
  expect(document.body.textContent).not.toContain("无依据的伪造内容");
  expect(localStorage.length).toBe(0);
  expect(path).toBe("/workbench/demo");
});

it.each(["测试书目，第 3 页", "javascript:alert(1)"])(
  "非网页出处 %s 逐字展示为纯文本",
  async (citation) => {
    const entry = { ...longevity, citations: [citation] };
    await openWish([entry]);
    request
      .mockResolvedValueOnce(Response.json([entry]))
      .mockResolvedValueOnce(model([{ ...choice(longevity), citation }]));
    await click(wish);
    await post();
    const evidence = within(screen.getByRole("region", { name: "选纹依据" }));
    expect(evidence.getByText(citation)).toBeTruthy();
    expect(evidence.queryByRole("link")).toBeNull();
  },
);

it("取消后即使模型迟到也不能落盘或跳转", async () => {
  await openWish();
  let respond!: (response: Response) => void;
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
  await click(wish);
  await post();
  expect(screen.getByText("AI 正在生成第 1 轮…")).toBeTruthy();
  await click("取消生成");
  expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => respond(model([choice(longevity)])));
  expect(screen.getByRole("alert").textContent).toContain("已取消");
  expect(localStorage.length).toBe(0);
  expect(path).toBe("/workbench/demo");
});

it("知识库不可用和代理拒绝访问时可重试，保留已完成的诊断且不泄露返回正文", async () => {
  await openWish();
  request
    .mockResolvedValueOnce(new Response("调试信息", { status: 500 }))
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(model([choice(longevity)], 150))
    .mockResolvedValueOnce(new Response("调试信息", { status: 401 }));
  await click(wish);
  const access = screen.getByLabelText<HTMLInputElement>("访问码（选填）");
  await act(() => {
    fireEvent.change(access, { target: { value: "不可编码的示例" } });
  });
  await post();
  expect(screen.getByRole("alert").textContent).toContain("无法发送的字符");
  expect(request).not.toHaveBeenCalled();
  expect(access.value).toBe("");
  await act(() => {
    fireEvent.change(access, { target: { value: "test-expired" } });
  });
  await post();
  expect(screen.getByRole("alert").textContent).toContain("知识库暂不可用");
  expect(access.value).toBe("test-expired");
  await post();
  expect(screen.getByRole("alert").textContent).toContain("访问码");
  expect(access.value).toBe("");
  expect(access.disabled).toBe(false);
  expect(screen.getByRole("list", { name: "生成诊断" }).textContent).toContain(
    "C002",
  );
  expect(document.body.textContent).not.toContain("调试信息");
  expect(request).toHaveBeenCalledTimes(4);
  expect(localStorage.length).toBe(0);
  await act(() => {
    fireEvent.change(access, { target: { value: "test-renewed" } });
  });
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(model([choice(longevity)]));
  await post();
  expect(
    new Headers(request.mock.lastCall?.[1]?.headers).get("X-Access-Code"),
  ).toBe("test-renewed");
  expect(JSON.stringify(stored())).not.toContain("test-renewed");
});

it("本机保存失败时保留当前设计和输入", async () => {
  await openWish();
  request
    .mockResolvedValueOnce(Response.json([longevity]))
    .mockResolvedValueOnce(model([choice(longevity)]));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error();
  });
  await click(wish);
  await post();
  expect(screen.getByRole("alert").textContent).toContain("无法保存新设计");
  expect(field().value).toBe(wish);
  expect(path).toBe("/workbench/demo");
  expect(localStorage.length).toBe(0);
});
