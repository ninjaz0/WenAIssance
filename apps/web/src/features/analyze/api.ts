// 调用视觉服务的解纹接口。返回值先过 analysis 契约，不合格的结果不交给页面。

import { type Analysis, validateAnalysis } from "@wenaissance/contracts";
import type { Roi } from "./geometry";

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
};

async function call(
  url: string,
  init: RequestInit,
  code: string,
): Promise<Analysis> {
  const headers = new Headers(init.headers);
  if (code) headers.set("X-Access-Code", code);
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch {
    throw new ApiError(0, "offline", "连不上视觉服务，请确认已运行 pnpm dev");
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
        : (MESSAGES[response.status] ?? `解纹失败（HTTP ${response.status}）`),
    );
  }
  if (!validateAnalysis(body)) {
    const where = validateAnalysis.errors?.[0]?.instancePath || "/";
    throw new ApiError(502, "contract", `解纹结果不符合契约，位置 ${where}`);
  }
  return body;
}

export function analyze(
  image: Blob,
  roi: Roi | null,
  code = "",
): Promise<Analysis> {
  const form = new FormData();
  form.append("file", image, image instanceof File ? image.name : "photo.jpg");
  if (roi) form.append("roi", JSON.stringify(roi));
  return call("/api/analyze", { method: "POST", body: form }, code);
}

export function choose(
  id: string,
  index: number,
  code = "",
): Promise<Analysis> {
  return call(
    `/api/analyze/${encodeURIComponent(id)}/choose`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index }),
    },
    code,
  );
}

/** 服务按约定把工作图存在 /files/work/<解纹编号>.png。 */
export const workImage = (analysis: Analysis) =>
  `/files/work/${analysis.id}.png`;

/**
 * 上传前用画布重画一遍：按 EXIF 摆正手机照片，长边缩到 3000 像素以内，铺白底转 JPEG。
 * 框选坐标以重画后的图为准。浏览器不支持时原样上传。
 */
export async function prepare(file: File, maxSide = 3000): Promise<Blob> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof document === "undefined"
  )
    return file;
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.92),
    );
    return blob ?? file;
  } catch {
    return file;
  }
}
