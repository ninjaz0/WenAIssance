import { useSyncExternalStore } from "react";

// 沿用对话栏原有的键。分享始终走同源，另配的视觉服务单独记码。
const localKey = "wenaissance:workbench:access-code";
const listeners = new Set<() => void>();
const fallback = new Map<string, string>();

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

export function useAccessCode(base = import.meta.env.VITE_API_BASE ?? "") {
  const endpoint = base.trim().replace(/\/+$/, "");
  const key = endpoint ? `${localKey}:${endpoint}` : localKey;
  const value = useSyncExternalStore(subscribe, () => read(key), () => "");
  return {
    code: value,
    setCode: (code: string) => write(key, code),
    // 过期请求的 401 不能清掉用户刚换的新码。
    rejectCode: (sent: string) => {
      if (sent && sent === read(key).trim()) write(key, "");
    },
  };
}
