import type { Wenpu } from "@wenaissance/contracts";
import { useEffect, useMemo, useState } from "react";

export function attachment(images: unknown, href: string) {
  if (images && typeof images === "object" && Object.hasOwn(images, href)) {
    const image = Reflect.get(images, href);
    if (typeof image === "string" && image.startsWith("data:image/"))
      return image;
  }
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
  signal.throwIfAborted();
  const image = new Image();
  image.src = data;
  await image.decode?.();
  return data;
}

type Result = {
  urls: Set<string>;
  images?: Record<string, string>;
  error?: string;
  retry?: () => void;
};

// 原稿和候选各自持有一组请求。即使地址相同，也不能沿用上一份候选的加载结果。
export function useImages(
  w: Wenpu | undefined,
  attachments: unknown,
  candidate = false,
) {
  const urls = useMemo(() => {
    const urls = new Set<string>();
    if (!w) return urls;
    const add = (id: string) => {
      const motif = w.motifs[id];
      if (
        motif?.kind === "raster" &&
        !motif.href.startsWith("data:") &&
        !attachment(attachments, motif.href)
      )
        urls.add(motif.href);
    };
    // 采用会写入整份纹谱，未排入图层的位图母题也要检查。
    if (candidate) Object.keys(w.motifs).forEach(add);
    else
      for (const layer of w.layers)
        if (layer.type !== "fill")
          for (const item of layer.items) add(item.motif);
    return urls;
  }, [w, attachments, candidate]);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!urls.size) return;
    const controller = new AbortController();
    const images = new Map<string, string>();
    const failed = new Set<string>();
    function retry() {
      const pending = [...failed];
      failed.clear();
      setResult(undefined);
      pending.forEach(load);
    }
    async function load(href: string) {
      try {
        const data = await readImage(href, controller.signal);
        if (controller.signal.aborted) return;
        images.set(href, data);
        if (images.size === urls.size)
          setResult({ urls, images: Object.fromEntries(images) });
      } catch {
        if (controller.signal.aborted) return;
        failed.add(href);
        setResult({
          urls,
          error: `无法读取配图 ${href}，请确认图片地址或随设计提供附件。`,
          retry,
        });
      }
    }
    urls.forEach(load);
    return () => controller.abort();
  }, [urls]);
  const current = result?.urls === urls ? result : undefined;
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
    ready: !urls.size || !!current?.images,
    error: current?.error,
    retry: current?.retry,
  };
}

export type Images = ReturnType<typeof useImages>;
