import { parse } from "@wenaissance/wenpu";
import { afterEach, expect, it, vi } from "vitest";
import generators from "../../../../contracts/fixtures/wenpu/generators.json" with {
  type: "json",
};
import {
  type ChatRequest,
  createHttpLlm,
  LlmHttpError,
  runAgent,
} from "../index.ts";

const request: ChatRequest = {
  model: "text",
  messages: [{ role: "user", content: "把主层换为 p4m" }],
  response_format: { type: "json_object" },
};
const body = {
  model: "test-model",
  choices: [{ message: { role: "assistant", content: '{"ops":[]}' } }],
  usage: { total_tokens: 23 },
};

function mockFetch(response: Response) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

it("默认向同源代理 POST JSON，未设置访问码时省略请求头", async () => {
  const fetch = mockFetch(Response.json(body));
  await expect(createHttpLlm()(request)).resolves.toEqual(body);
  expect(fetch).toHaveBeenCalledWith("/api/llm/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
});

it("保留服务路径前缀，带访问码的请求拒绝重定向，支持 vision 模型位", async () => {
  const fetch = mockFetch(Response.json(body));
  const llm = createHttpLlm({
    baseUrl: "https://example.test/prefix/",
    accessCode: "example-code",
  });
  await llm({ ...request, model: "vision" });
  expect(fetch).toHaveBeenCalledWith(
    "https://example.test/prefix/api/llm/chat",
    {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-Access-Code": "example-code",
      },
      body: JSON.stringify({ ...request, model: "vision" }),
    },
  );
});

it("取消进行中的请求时，runAgent 透传 AbortError 且不重试", async () => {
  const controller = new AbortController();
  const fetch = vi.fn<typeof globalThis.fetch>((_url, init) => {
    const signal = init?.signal;
    if (!signal) throw Error("未传入取消信号");
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  });
  vi.stubGlobal("fetch", fetch);
  const pending = runAgent({
    wenpu: parse(generators),
    instruction: "换色",
    llm: createHttpLlm({ signal: controller.signal }),
  });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1]?.signal).toBe(controller.signal);
});

it("BASE 服务错误保留状态码、业务码和原文，Agent 不重复扣费", async () => {
  const error = { code: "BUDGET_EXCEEDED", message: "今日调用已达上限" };
  const fetch = mockFetch(Response.json({ error }, { status: 429 }));
  const promise = runAgent({
    wenpu: parse(generators),
    instruction: "换色",
    llm: createHttpLlm(),
  });
  await expect(promise).rejects.toBeInstanceOf(LlmHttpError);
  await expect(promise).rejects.toMatchObject({ status: 429, ...error });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("网关非 JSON 错误保留 HTTP 状态，避免泄露原始页面", async () => {
  mockFetch(new Response("<html>bad gateway</html>", { status: 502 }));
  await expect(createHttpLlm()(request)).rejects.toMatchObject({
    code: "HTTP_502",
    status: 502,
  });
});

it("拒绝缺少有效对话结果的 200 响应", async () => {
  mockFetch(Response.json({ choices: [] }));
  await expect(createHttpLlm()(request)).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
    status: 200,
  });
});
