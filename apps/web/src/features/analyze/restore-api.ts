import type { Analysis } from "@wenaissance/contracts";
import { ApiError, request } from "./api";

/** 只取透明画布的 alpha 通道，按行打包为掩膜，不上传工作图或颜色。 */
export function encodeDamage(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法使用画布，请换一个浏览器");
  const { width, height } = canvas;
  const { data } = context.getImageData(0, 0, width, height);
  const bits = new Uint8Array(Math.ceil((width * height) / 8));
  for (let i = 0; i < width * height; i++) {
    if (data[4 * i + 3] >= 128) bits[i >> 3] |= 128 >> (i & 7);
  }
  if (!bits.some(Boolean)) throw new Error("请先在工作图上涂抹破损处");
  let bytes = "";
  for (let i = 0; i < bits.length; i += 8192)
    bytes += String.fromCharCode(...bits.subarray(i, i + 8192));
  return btoa(bytes);
}

export async function restoreFragment(
  analysis: Analysis,
  mask: string,
  code: string,
  signal: AbortSignal,
) {
  const cell = analysis.cell;
  if (!cell || analysis.chosen == null) throw new Error("请先选择晶格候选");
  const body = await request(
    "/api/restore",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        analysis_id: analysis.id,
        chosen: analysis.chosen,
        mask,
      }),
    },
    code,
    signal,
  );
  const fail = new ApiError(502, "invalid_restore", "复原结果不完整，请重试");
  if (!body || typeof body !== "object") throw fail;
  const data = body as Record<string, unknown>;
  function png(value: unknown) {
    if (
      typeof value !== "string" ||
      !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)
    )
      throw fail;
    return `data:image/png;base64,${value}`;
  }
  function svg(value: unknown) {
    if (
      typeof value !== "string" ||
      !value.startsWith("<svg ") ||
      !value.endsWith("</svg>")
    )
      throw fail;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}`;
  }
  // 单独读取无损计数，不能由归一化后的灰度图反推。
  const size = cell.width * cell.height;
  if (
    typeof data.counts !== "string" ||
    data.counts.length !== 4 * Math.ceil((size * 4) / 3)
  )
    throw fail;
  let bytes: string;
  try {
    bytes = atob(data.counts);
  } catch {
    throw fail;
  }
  if (bytes.length !== size * 4) throw fail;
  const counts = new Uint32Array(size);
  let max = 0;
  let missing = 0;
  for (let i = 0; i < size; i++) {
    const j = i * 4;
    const count =
      bytes.charCodeAt(j) +
      bytes.charCodeAt(j + 1) * 256 +
      bytes.charCodeAt(j + 2) * 65536 +
      bytes.charCodeAt(j + 3) * 16777216;
    if (count > analysis.image.width * analysis.image.height) throw fail;
    counts[i] = count;
    if (!count) missing++;
    max = Math.max(max, count);
  }
  return {
    width: cell.width,
    height: cell.height,
    counts,
    max,
    missing,
    assets: [
      { href: png(data.cell), label: "复原循环单元", file: "cell.png" },
      { href: png(data.evidence), label: "复原证据图", file: "evidence.png" },
      { href: svg(data.line), label: "复原线稿", file: "line.svg" },
      { href: svg(data.color), label: "复原色稿", file: "color.svg" },
    ],
  };
}

export type Restoration = Awaited<ReturnType<typeof restoreFragment>>;

export function downloadCounts({ width, counts }: Restoration) {
  const rows = [];
  for (let start = 0; start < counts.length; start += width) {
    rows.push(counts.subarray(start, start + width).join(","));
  }
  const url = URL.createObjectURL(
    new Blob([rows.join("\n")], { type: "text/csv" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "restore-counts.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
