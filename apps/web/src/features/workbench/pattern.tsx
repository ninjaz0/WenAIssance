import type { Item, Layer, Wenpu } from "@wenaissance/contracts";
import { type Ref, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { renderRegion } from "../../../../../packages/wenpu/src/index";
import { layerCost } from "./complexity";
import type { Pattern } from "./editor";

export function region(w: Wenpu, attachments?: unknown, missing?: Set<string>) {
  return renderRegion(
    w,
    { widthMm: 2 * w.repeat.w, heightMm: 2 * w.repeat.h },
    {
      resolveHref(href) {
        if (
          attachments &&
          typeof attachments === "object" &&
          Object.hasOwn(attachments, href)
        ) {
          const image = Reflect.get(attachments, href);
          if (typeof image === "string" && image.startsWith("data:image/"))
            return image;
        }
        if (!href.startsWith("data:")) missing?.add(href);
        return href;
      },
    },
  );
}

function image(svg: string) {
  const uri = encodeURIComponent(svg)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
  return `url("data:image/svg+xml,${uri}")`;
}

// 大纹谱的 data URL 会让浏览器在每次切换背景时解析数十万字符的 CSS。
function useBackground(svg?: string) {
  const large =
    svg && svg.length > 65536 && typeof URL.createObjectURL === "function"
      ? svg
      : undefined;
  const [url, setUrl] = useState<string>();
  useLayoutEffect(() => {
    if (!large) return;
    const object = URL.createObjectURL(
      new Blob([large], { type: "image/svg+xml" }),
    );
    setUrl(`url("${object}")`);
    return () => URL.revokeObjectURL(object);
  }, [large]);
  return useMemo(() => (large ? url : svg && image(svg)), [large, svg, url]);
}
function Static({ svg }: { svg: string }) {
  return (
    <div
      className="wb-static"
      style={{ backgroundImage: useBackground(svg) }}
    />
  );
}

// 只取本次渲染实际用到的配图。分层拖动时复用同一份数据，不再请求图片。
async function readImage(href: string, signal: AbortSignal) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) throw Error("只支持本站图片");
  const res = await fetch(url, { signal });
  const type = res.headers.get("Content-Type");
  if (!res.ok || !type?.startsWith("image/"))
    throw Error(`无法读取配图 ${href}，请确认图片地址或随设计提供附件。`);
  const blob = new Blob([await res.arrayBuffer()], { type });
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

export function usePattern(w: Wenpu, attachments: unknown) {
  const { svg, missing } = useMemo(() => {
    const missing = new Set<string>();
    return { svg: region(w, attachments, missing), missing };
  }, [w, attachments]);
  const [loaded, setLoaded] = useState<{
    missing: Set<string>;
    images?: Record<string, string>;
    error?: string;
  }>();
  useEffect(() => {
    if (!missing.size) return;
    const controller = new AbortController();
    Promise.all(
      [...missing].map(async (href) => [
        href,
        await readImage(href, controller.signal),
      ]),
    )
      .then((entries) => {
        if (!controller.signal.aborted)
          setLoaded({ missing, images: Object.fromEntries(entries) });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setLoaded({ missing, error: error.message });
      });
    return () => controller.abort();
  }, [missing]);
  const resolved = useMemo(() => {
    if (!missing.size) return { svg, images: attachments };
    if (loaded?.missing !== missing || !loaded.images)
      return { error: loaded?.missing === missing ? loaded.error : undefined };
    const images = {
      ...(typeof attachments === "object" ? attachments : {}),
      ...loaded.images,
    };
    return { svg: region(w, images), images };
  }, [w, svg, missing, attachments, loaded]);
  return {
    background: useBackground(resolved.svg),
    images: resolved.images,
    error: resolved.error,
  };
}

// 三段内容保留实例原来的绘制顺序，当前图层只混合一次不透明度。
export function dragPattern(
  w: Wenpu,
  layer: Pattern,
  index: number,
  images: unknown,
) {
  const position = w.layers.indexOf(layer);
  function paint(layers: Layer[]) {
    if (!layers.length) return;
    return region({ ...w, layers: layers as Wenpu["layers"] }, images);
  }
  function part(items: Item[]) {
    if (!items.length) return;
    return paint([{ ...layer, items, opacity: 1 }]);
  }
  const [nx, ny] = layer.div ?? [1, 1];
  const maxLiveCopies = 128;
  const simplify =
    layerCost(w, { ...layer, items: [layer.items[index]] }).cost >
    maxLiveCopies;
  return {
    below: paint(w.layers.slice(0, position)),
    before: part(layer.items.slice(0, index)),
    after: part(layer.items.slice(index + 1)),
    above: paint(w.layers.slice(position + 1)),
    opacity: layer.opacity,
    simplify,
    selected(item: Item, moving = false) {
      if (!moving) return image(part([item]) ?? "");
      const full = { ...layer, items: [item], opacity: 1 };
      if (!simplify && layerCost(w, full).cost <= maxLiveCopies)
        return image(paint([full]) ?? "");
      // 高阶群或密集等分下，先保留跟手的源实例，松手后再完整展开。
      const current: Pattern = {
        type: "wallpaper",
        id: layer.id,
        group: "p1",
        items: [{ ...item, at: [item.at[0] / nx, item.at[1] / ny] }],
      };
      if (layerCost(w, current).cost > maxLiveCopies) return "";
      return image(paint([current]) ?? "");
    },
  };
}
export function DragSurface({
  pattern,
  item,
  live,
}: {
  pattern: ReturnType<typeof dragPattern>;
  item: Item;
  live: Ref<HTMLDivElement>;
}) {
  const { below, before, after, above, opacity, selected } = pattern;
  return (
    <>
      {below && <Static svg={below} />}
      <div className="wb-composite" style={{ opacity }}>
        {before && <Static svg={before} />}
        <div
          ref={live}
          className="wb-live"
          style={{ backgroundImage: selected(item) }}
        />
        {after && <Static svg={after} />}
      </div>
      {above && <Static svg={above} />}
    </>
  );
}
