// 调用视觉服务的解纹接口。返回值先过 analysis 契约，不合格的结果不交给页面。
// 请求和 /files/ 资源都按 VITE_API_BASE 解析；留空时走同源，契约里仍存相对地址。

import {
  type Analysis,
  type KbEntry,
  type Recognition,
  type Source,
  validateAnalysis,
  validateKbEntry,
  validateRecognition,
  validateSource,
} from "@wenaissance/contracts";
import { apiBase } from "../../app/access-code";
import { type Roi, roiProblem } from "./geometry";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const MESSAGES: Record<number, string> = {
  401: "需要访问码",
  409: "这张图没有晶格候选可切换",
  413: "图片太大，请换一张不超过 25 MB 的图",
  429: "请求太频繁，请稍后再试",
  504: "服务响应超时",
};

/** 把服务返回的相对地址（/api/…、/files/…）换成能请求的地址。绝对地址和 data、blob 地址原样返回。 */
export function serviceUrl(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return `${apiBase()}${path}`;
}

export const isAbort = (err: unknown) =>
  err instanceof DOMException && err.name === "AbortError";

export async function request(
  path: string,
  init: RequestInit,
  code: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const headers = new Headers(init.headers);
  const authenticated = init.method === "POST" && !!code;
  if (authenticated) headers.set("X-Access-Code", code);
  let response: Response;
  try {
    response = await fetch(serviceUrl(path), {
      ...init,
      headers,
      signal,
      ...(authenticated ? { redirect: "error" } : {}),
    });
  } catch (err) {
    if (isAbort(err) || signal?.aborted) throw err;
    throw new ApiError(0, "offline", "连不上视觉服务，请检查网络后重试");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      body && typeof body === "object" && "error" in body
        ? (body.error as { code?: unknown; message?: unknown })
        : undefined;
    throw new ApiError(
      response.status,
      typeof error?.code === "string" ? error.code : `http_${response.status}`,
      typeof error?.message === "string"
        ? error.message
        : (MESSAGES[response.status] ?? `请求失败（HTTP ${response.status}）`),
    );
  }
  return body;
}

async function call(
  path: string,
  init: RequestInit,
  code: string,
  signal?: AbortSignal,
): Promise<Analysis> {
  const body = await request(path, init, code, signal);
  if (!validateAnalysis(body)) {
    const where = validateAnalysis.errors?.[0]?.instancePath || "/";
    throw new ApiError(502, "contract", `解纹结果不符合契约，位置 ${where}`);
  }
  return body;
}

export type Curated = { source: Source; image: string; roi: Roi };

function validSample(value: unknown): value is Curated {
  if (!value || typeof value !== "object") return false;
  const { image, source, roi } = value as Partial<Curated>;
  return (
    typeof image === "string" &&
    /^\/files\/curated\/[1-5]\.jpg$/.test(image) &&
    validateSource(source) &&
    source.license === "CC0" &&
    /^met:\d+$/.test(source.id) &&
    source.url ===
      `https://www.metmuseum.org/art/collection/search/${source.id.slice(4)}` &&
    !!roi &&
    (roi.type === "rect" || roi.type === "quad") &&
    Array.isArray(roi.points) &&
    roi.points.length === 4 &&
    roi.points.every(
      (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
    ) &&
    !roiProblem(roi)
  );
}

export async function getSamples(signal: AbortSignal): Promise<Curated[]> {
  const entries = await request(
    "/files/curated/index.json",
    { method: "GET", cache: "no-cache" },
    "",
    signal,
  );
  if (
    !Array.isArray(entries) ||
    entries.length !== 5 ||
    !entries.every(validSample) ||
    new Set(entries.map((e) => e.source.id)).size !== entries.length ||
    new Set(entries.map((e) => e.image)).size !== entries.length
  )
    throw new Error("精选图清单不完整，请重新准备");
  return entries;
}

export async function getSampleImage(
  sample: Curated,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(serviceUrl(sample.image), {
    signal,
    cache: "no-cache",
  });
  if (!response.ok) throw new Error("这张精选图暂时无法读取，请换一张");
  return response.blob();
}

function formData(image: Blob, roi: Roi | null, source?: Source) {
  const form = new FormData();
  form.append("file", image, image instanceof File ? image.name : "photo.jpg");
  if (roi) form.append("roi", JSON.stringify(roi));
  if (source) form.append("source", JSON.stringify(source));
  return form;
}

export function analyze(
  image: Blob,
  roi: Roi | null,
  code = "",
  signal?: AbortSignal,
  source?: Source,
): Promise<Analysis> {
  return call(
    "/api/analyze",
    { method: "POST", body: formData(image, roi, source) },
    code,
    signal,
  );
}

export type Identification = {
  result: Recognition;
  cards: KbEntry[];
  kbUnavailable: boolean;
};

export async function recognize(
  image: Blob,
  roi: Roi | null,
  code = "",
  signal?: AbortSignal,
  source?: Source,
): Promise<Identification> {
  const result = await request(
    "/api/recognize",
    { method: "POST", body: formData(image, roi, source) },
    code,
    signal,
  );
  if (!validateRecognition(result))
    throw new ApiError(502, "contract", "识纹结果不符合契约");
  let cards: KbEntry[] = [];
  let kbUnavailable = false;
  if (!result.out_of_taxonomy && result.kb_cards.length) {
    try {
      const entries = await request(
        "/api/kb",
        { method: "GET", cache: "no-store" },
        "",
        signal,
      );
      if (!Array.isArray(entries)) throw new Error("知识库格式有误");
      cards = entries.filter(
        (entry): entry is KbEntry =>
          validateKbEntry(entry) &&
          entry.verified.status === "verified" &&
          entry.citations.some((c) => c.trim()) &&
          result.kb_cards.includes(entry.id) &&
          result.motifs.some((m) => m.kb === entry.id && m.name === entry.name),
      );
    } catch (err) {
      if (isAbort(err) || signal?.aborted) throw err;
      kbUnavailable = true;
    }
  }
  // 保存到设计中的可展示条目也以最新核验状态为准。
  return {
    result: {
      ...result,
      kb_cards: result.kb_cards.filter((id) => cards.some((c) => c.id === id)),
    },
    cards,
    kbUnavailable,
  };
}

export function choose(
  id: string,
  index: number,
  code = "",
  signal?: AbortSignal,
): Promise<Analysis> {
  if (!id)
    return Promise.reject(
      new ApiError(0, "no_analysis", "还没有解纹结果，请先解纹"),
    );
  return call(
    `/api/analyze/${encodeURIComponent(id)}/choose`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index }),
    },
    code,
    signal,
  );
}

export type PickedMotif = Analysis["motifs"][number];

function validMotif(value: unknown): value is PickedMotif {
  if (!value || typeof value !== "object") return false;
  const { id, bbox, mask, svg } = value as Partial<PickedMotif>;
  return (
    typeof id === "string" &&
    /^m\d+$/.test(id) &&
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox.every(Number.isFinite) &&
    bbox[2] > 0 &&
    bbox[3] > 0 &&
    typeof mask === "string" &&
    mask.startsWith("/files/") &&
    (svg === null || typeof svg === "string")
  );
}

/** 在循环单元图（没有循环单元时是工作图）上点选母题，坐标是该图的像素。 */
export async function pickMotif(
  id: string,
  x: number,
  y: number,
  code = "",
  signal?: AbortSignal,
): Promise<PickedMotif> {
  const body = await request(
    `/api/analyze/${encodeURIComponent(id)}/motif`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x, y }),
    },
    code,
    signal,
  );
  if (!validMotif(body))
    throw new ApiError(502, "contract", "母题结果不符合契约");
  return body;
}

/** 服务按约定把工作图存在 /files/work/<解纹编号>.png。 */
export const workImage = (analysis: Analysis) =>
  serviceUrl(`/files/work/${analysis.id}.png`);

type Drawable = {
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
};

/** 解码成可画到画布上的图，按 EXIF 摆正。先用 createImageBitmap，不支持或失败时用 <img>。 */
async function decode(file: Blob): Promise<Drawable | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // 落到 <img>
    }
  }
  if (typeof Image !== "function" || typeof URL.createObjectURL !== "function")
    return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    // 浏览器给 <img> 和 drawImage 默认按 EXIF 摆正（image-orientation: from-image）。
    if (typeof img.decode !== "function") return null;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function redraw(file: Blob, maxSide: number): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const image = await decode(file);
  if (!image) return null;
  try {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.92),
    );
  } catch {
    return null;
  } finally {
    image.close?.();
  }
}

/** 预览与上传必须使用同一份已摆正的像素，不能退回可能含 EXIF 方向的原件。 */
export async function prepare(file: File, maxSide = 3000): Promise<Blob> {
  const drawn = await redraw(file, maxSide);
  if (!drawn)
    throw new Error("这张图片无法读取或摆正，请在相册里重新保存，或换一张图。");
  return drawn;
}
