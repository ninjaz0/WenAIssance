import type { Wenpu } from "@wenaissance/contracts";
import { useEffect, useMemo, useState } from "react";

export function attachment(images: unknown, href: string) {
  if (images && typeof images === "object" && Object.hasOwn(images, href)) {
    const image = Reflect.get(images, href);
    if (typeof image === "string" && image.startsWith("data:image/"))
      return image;
  }
}

async function decodeData(data: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (data.slice(0, 11).toLowerCase() !== "data:image/") throw Error();
  const image = new Image();
  image.src = data;
  await image.decode?.();
}

async function readImage(href: string, signal: AbortSignal) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) throw Error("只支持本站图片");
  const res = await fetch(url, { signal });
  const type = res.headers.get("Content-Type");
  if (!res.ok || !type?.startsWith("image/")) throw Error();
  const blob = new Blob([await res.arrayBuffer()], { type });
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
  await decodeData(data, signal);
  return data;
}

type Sources = Map<string, string | undefined>;

type Result = {
  sources: Sources;
  ready?: boolean;
  images?: Record<string, string>;
  error?: string;
  retry?: () => void;
};

function failureMessage(href: string, inline: boolean) {
  if (!inline) return `无法读取配图 ${href}，请确认图片地址或随设计提供附件。`;
  return href.startsWith("data:")
    ? "配图「内嵌图片」无法解码，请重新提供有效图片。"
    : `配图 ${href} 无法解码，请重新提供附件。`;
}

// 原稿和候选各自持有一组请求。即使地址相同，也不能沿用上一份候选的加载结果。
export function useImages(
  w: Wenpu | undefined,
  attachments: unknown,
  candidate = false,
) {
  const sources = useMemo(() => {
    const sources: Sources = new Map();
    if (!w) return sources;
    const add = (id: string) => {
      const motif = w.motifs[id];
      if (motif?.kind !== "raster" || sources.has(motif.href)) return;
      const inline = attachment(attachments, motif.href);
      if (inline) sources.set(motif.href, inline);
      else if (motif.href.startsWith("data:"))
        sources.set(motif.href, motif.href);
      else sources.set(motif.href, undefined);
    };
    // 采用会写入整份纹谱，未排入图层的位图母题也要检查。
    if (candidate) Object.keys(w.motifs).forEach(add);
    else
      for (const layer of w.layers)
        if (layer.type !== "fill")
          for (const item of layer.items) add(item.motif);
    return sources;
  }, [w, attachments, candidate]);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!sources.size) return;
    const controller = new AbortController();
    const fetched = new Map<string, string>();
    const done = new Set<string>();
    const failed = new Set<string>();
    function retry() {
      if (controller.signal.aborted) return;
      const pending = [...failed];
      failed.clear();
      setResult(undefined);
      pending.forEach(load);
    }
    async function load(href: string) {
      const inline = sources.get(href);
      try {
        if (inline !== undefined) {
          await decodeData(inline, controller.signal);
          if (controller.signal.aborted) return;
        } else {
          const data = await readImage(href, controller.signal);
          if (controller.signal.aborted) return;
          fetched.set(href, data);
        }
        done.add(href);
        if (done.size === sources.size)
          setResult({
            sources,
            ready: true,
            images: fetched.size ? Object.fromEntries(fetched) : undefined,
          });
      } catch {
        if (controller.signal.aborted) return;
        failed.add(href);
        setResult({
          sources,
          error: failureMessage(href, inline !== undefined),
          retry,
        });
      }
    }
    for (const href of sources.keys()) void load(href);
    return () => controller.abort();
  }, [sources]);
  const current = result?.sources === sources ? result : undefined;
  const images = useMemo(
    () =>
      current?.images
        ? {
            ...(typeof attachments === "object" ? attachments : {}),
            ...current.images,
          }
        : attachments,
    [current?.images, attachments],
  );
  return {
    images,
    ready: !sources.size || !!current?.ready,
    error: current?.error,
    retry: current?.retry,
  };
}

export type Images = ReturnType<typeof useImages>;
