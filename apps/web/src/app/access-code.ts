import { useSyncExternalStore } from "react";

// 沿用对话栏原有的键。分享始终走同源，另配的视觉服务单独记码。
const localKey = "wenaissance:workbench:access-code";
const listeners = new Set<() => void>();
const fallback = new Map<string, string>();

/** 取码和发请求必须使用相同的服务前缀。 */
export function apiBase(raw: unknown = import.meta.env.VITE_API_BASE): string {
  return typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
}

// 浏览器遇到无法编码的请求头会在收到 401 之前抛错。避免把原始报错或访问码展示给用户。
export function accessCodeProblem(code: string) {
  if (!code) return;
  try {
    new Headers().set("X-Access-Code", code);
  } catch {
    return "访问码含有无法发送的字符，请检查后重试。";
  }
}

function storageKey(baseUrl: string) {
  if (!baseUrl) return localKey;
  // 显式填写本站地址也走同一份码。同域的其他路径前缀仍可能指向独立服务。
  if (typeof location !== "undefined" && URL.canParse(baseUrl, location.href)) {
    const url = new URL(baseUrl, location.href);
    if (url.href === `${location.origin}/`) return localKey;
  }
  return `${localKey}:${baseUrl}`;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

function read(key: string) {
  if (fallback.has(key)) return fallback.get(key) ?? "";
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    fallback.delete(key);
  } catch {
    // 禁用会话存储时仍可跨页使用，刷新即丢弃。
    fallback.set(key, value);
  }
  for (const notify of listeners) notify();
}

export function useAccessCode(base?: string) {
  const baseUrl = apiBase(base);
  const key = storageKey(baseUrl);
  const value = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => "",
  );
  return {
    baseUrl,
    code: value,
    setCode: (code: string) => write(key, code),
    // 过期请求的 401 不能清掉用户刚换的新码。
    rejectCode: (sent: string) => {
      if (sent && sent === read(key).trim()) write(key, "");
    },
  };
}
