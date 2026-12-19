import type { AgentInput, ChatResponse } from "./types.ts";

export class LlmHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "LlmHttpError";
    this.status = status;
    this.code = code;
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function isChatResponse(value: unknown): value is ChatResponse {
  if (!object(value) || !Array.isArray(value.choices) || !value.choices.length)
    return false;
  if (value.model !== undefined && typeof value.model !== "string")
    return false;
  return value.choices.every(
    (choice) =>
      object(choice) &&
      object(choice.message) &&
      (typeof choice.message.content === "string" ||
        choice.message.content === null),
  );
}

export function createHttpLlm({
  baseUrl = "",
  accessCode,
  signal,
}: {
  baseUrl?: string;
  accessCode?: string;
  signal?: AbortSignal;
} = {}): AgentInput["llm"] {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/llm/chat`;
  return async (request) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (accessCode) headers["X-Access-Code"] = accessCode;
    const response = await fetch(url, {
      method: "POST",
      ...(accessCode ? { redirect: "error" } : {}),
      headers,
      body: JSON.stringify(request),
      signal,
    });
    const body: unknown = await response.json().catch(() => null);
    // 读取响应体时也可能取消，不能把取消误报为无效 JSON。
    signal?.throwIfAborted();
    if (object(body) && object(body.error)) {
      const { code, message } = body.error;
      if (typeof code === "string" && typeof message === "string") {
        throw new LlmHttpError(response.status, code, message);
      }
    }
    if (!response.ok) {
      throw new LlmHttpError(
        response.status,
        `HTTP_${response.status}`,
        `模型服务请求失败（HTTP ${response.status}）`,
      );
    }
    if (!isChatResponse(body)) {
      throw new LlmHttpError(
        response.status,
        "INVALID_RESPONSE",
        "模型服务未返回有效的对话响应",
      );
    }
    return body;
  };
}
