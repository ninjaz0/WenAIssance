// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/dom";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { skirt } from "../../../../packages/garment/src/pleat";
import { Share } from "../features/card/share";
import { Chat } from "../features/workbench/chat";
import { useChat } from "../features/workbench/use-chat";
import { useAccessCode } from "./access-code";
import { exportDesign } from "./design-store";

const key = "wenaissance:workbench:access-code";
const submit = "保存并生成只读链接";
const request = vi.fn<typeof fetch>();
const sample = { params: skirt, scarf: false, open: 74, color: 0, repeat: 80 };
const design = exportDesign("demo");
let root: Root;

function Conversation() {
  const chat = useChat(design, "main");
  return <Chat chat={chat} steps={design.steps} />;
}

function Editor() {
  const { code, setCode } = useAccessCode();
  return (
    <input
      aria-label="修改会话码"
      type="password"
      value={code}
      onChange={(e) => setCode(e.currentTarget.value)}
    />
  );
}

const render = (node: ReactNode) => act(() => root.render(node));
const input = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const change = (name: string, value: string) =>
  act(() => {
    fireEvent.change(input(name), { target: { value } });
  });
const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const sent = (index: number) =>
  new Headers(request.mock.calls[index]?.[1]?.headers).get("X-Access-Code");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

it("显式同源与默认地址共用解纹留下的会话码，刷新后对话和分享均无需重填", async () => {
  vi.stubEnv("VITE_API_BASE", ` ${location.origin}// `);
  sessionStorage.setItem(key, "test-session");
  request
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(
      Response.json({
        model: "test-model",
        choices: [
          {
            message: {
              content: JSON.stringify({
                ops: [{ op: "set_color", color: "ink", hex: "#A33824" }],
              }),
            },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ id: "ds_shared" }));
  await render(<Conversation />);
  await change("改纹指令", "把主纹换成朱砂红");
  await click("发送");
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    `${location.origin}/api/kb`,
    `${location.origin}/api/llm/chat`,
  ]);
  expect(sent(0)).toBeNull();
  expect(sent(1)).toBe("test-session");
  await render(<Share sample={sample} />);
  expect(screen.queryByLabelText("访问码")).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  await click(submit);
  expect(request.mock.calls[2]?.[0]).toBe("/api/designs");
  expect(request.mock.calls[2]?.[1]).toMatchObject({
    method: "POST",
    redirect: "error",
  });
  expect(sent(2)).toBe("test-session");
  for (const [url, init] of request.mock.calls) {
    expect(String(url)).not.toContain("test-session");
    expect(String(init?.body)).not.toContain("test-session");
  }
  expect(JSON.stringify(localStorage)).not.toContain("test-session");
  expect(screen.getByRole("link").getAttribute("href")).toBe(
    `${location.origin}/s/ds_shared`,
  );
  expect(screen.getByRole("img").getAttribute("src")).not.toContain(
    "test-session",
  );
});

it.each(["https://vision.example", `${location.origin}/other`])(
  "独立服务 %s 与本站分享互不传码，改码和清空只影响当前服务",
  async (endpoint) => {
    sessionStorage.setItem(key, "test-share");
    vi.stubEnv("VITE_API_BASE", `${endpoint}//`);
    await render(<Conversation />);
    await click("访问码");
    expect(input("访问码").value).toBe("");
    await change("访问码", "test-remote");
    request
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ id: "ds_shared" }));
    await change("改纹指令", "改色");
    await click("发送");
    expect(request.mock.calls[1]?.[0]).toBe(`${endpoint}/api/llm/chat`);
    expect(sent(1)).toBe("test-remote");
    await render(<Share sample={sample} />);
    await click(submit);
    expect(sent(2)).toBe("test-share");
    await render(<Conversation />);
    await click("已填访问码");
    expect(input("访问码").value).toBe("test-remote");
    await change("访问码", "test-edited");
    expect(sessionStorage.getItem(`${key}:${endpoint}`)).toBe("test-edited");
    await change("访问码", "");
    expect(sessionStorage.getItem(`${key}:${endpoint}`)).toBeNull();
    expect(sessionStorage.getItem(key)).toBe("test-share");
  },
);

it("禁用会话存储时仍能在当前页面切换模块，清空立即生效", async () => {
  const denied = () => {
    throw new DOMException("disabled", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(denied);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(denied);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(denied);
  await render(<Editor />);
  await change("修改会话码", "test-memory");
  await render(<Conversation />);
  await click("已填访问码");
  expect(input("访问码").value).toBe("test-memory");
  await change("访问码", "");
  await render(<Editor />);
  expect(input("修改会话码").value).toBe("");
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  vi.restoreAllMocks();
  await change("修改会话码", "new");
  await change("修改会话码", "");
});

it("分享只在明确提交时写入，拒绝旧码后能重试，迟到的 401 不影响新码", async () => {
  let finish!: (response: Response) => void;
  request
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ id: "ds_shared" }));
  await render(
    <>
      <Editor />
      <Share sample={sample} />
    </>,
  );
  await change("修改会话码", "test-stale");
  expect(request).not.toHaveBeenCalled();
  const form = screen.getByRole<HTMLButtonElement>("button", {
    name: submit,
  }).form;
  if (!form) throw Error("缺少分享表单");
  await act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(sent(0)).toBe("test-stale");
  await change("修改会话码", "test-new");
  await act(async () => finish(new Response(null, { status: 401 })));
  expect(sessionStorage.getItem(key)).toBe("test-new");
  expect(input("访问码").value).toBe("test-new");
  await click(submit);
  expect(sent(1)).toBe("test-new");
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(input("访问码").disabled).toBe(false);
  expect(input("访问码").value).toBe("");
  await change("访问码", "test-correct");
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => form.requestSubmit());
  expect(sent(2)).toBe("test-correct");
  expect(screen.getByRole("link", { name: "查看只读设计卡" })).toBeTruthy();
});

it("输入无法放入请求头的字符时，对话与分享允许重新填写且不发请求", async () => {
  await render(<Conversation />);
  await click("访问码");
  await change("访问码", "不可编码的示例");
  await change("改纹指令", "改色");
  await click("发送");
  expect(screen.getByRole("alert").textContent).toContain("无法发送的字符");
  expect(input("访问码").value).toBe("");
  expect(input("改纹指令").value).toBe("改色");
  await change("访问码", "不可编码的示例");
  await render(<Share sample={sample} />);
  await click(submit);
  expect(screen.getByRole("status").textContent).toContain("无法发送的字符");
  expect(input("访问码").value).toBe("");
  expect(sessionStorage.length).toBe(0);
  expect(request).not.toHaveBeenCalled();
});
