import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { vision } from "./paths.mjs";

const python = ["run", "--offline", "--no-sync", "--project", vision, "python"];
let ready = false;

// 新建的 Python 环境首次加载 OpenCV 可能较慢。单独检查一次，不占用单张图片的解码时间。
export function prepareShareQr() {
  if (ready) return;
  const result = spawnSync(
    "uv",
    [
      ...python,
      "-c",
      "import cv2, numpy; cv2.QRCodeDetector(); cv2.QRCodeDetectorAruco()",
    ],
    { timeout: 90000, stdio: "ignore" },
  );
  assert(result.error?.code !== "ETIMEDOUT", "二维码依赖加载超时");
  assert(!result.error, "无法启动二维码依赖检查，请确认已安装 uv");
  assert(result.status === 0, "二维码依赖不可用，请先运行 pnpm setup");
  ready = true;
}

export function shareUrl(base, { id, share_url }) {
  assert(
    typeof id === "string" &&
      /^ds_[A-Za-z0-9_-]{32}$/.test(id) &&
      share_url === `/s/${id}`,
    "保存返回的只读路径与设计编号不一致",
  );
  return new URL(share_url, base.origin).href;
}

export async function openShare(page, url) {
  // Playwright 的导航异常会带上完整链接。
  const response = await page.goto(url).catch(() => null);
  assert(response?.ok() && page.url() === url, "只读分享页打开失败或发生跳转");
}

export async function verifyShareQr(page, base, record) {
  const expected = shareUrl(base, record);
  const link = page.getByRole("link", { name: "查看只读设计卡", exact: true });
  // 定位失败时 Playwright 会打印匹配到的元素，里面可能有 href 或二维码地址。
  const href = await link.getAttribute("href").catch(() => null);
  assert(href === expected, "页面只读链接与保存结果不一致");
  // 读取页面实际加载的像素，不重发请求。无论成败，都不把只读链接写入命令行或日志。
  const qr = page.getByAltText("只读设计卡二维码");
  let png;
  try {
    await qr.waitFor({ state: "visible" });
    png = await qr.evaluate(async (image) => {
      await image.decode();
      const size = image.naturalWidth;
      if (size <= 100 || size > 2048 || size !== image.naturalHeight)
        throw Error("只读二维码尺寸异常");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      canvas.getContext("2d").drawImage(image, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1];
    });
  } catch {
    throw Error("无法读取只读二维码像素，请检查图像和尺寸");
  }
  prepareShareQr();
  const result = spawnSync(
    "uv",
    [...python, resolve(import.meta.dirname, "e2e-qr.py")],
    { input: Buffer.from(png, "base64"), timeout: 15000, encoding: "utf8" },
  );
  assert(result.error?.code !== "ETIMEDOUT", "本机二维码解码超时");
  assert(!result.error, "本机二维码解码器启动失败");
  assert(result.status === 0, "只读二维码无法解码，请检查图像及视觉服务环境");
  assert(result.stdout === expected, "二维码内容与只读链接不一致");
  return result.stdout;
}
