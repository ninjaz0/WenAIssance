import { execFileSync } from "node:child_process";
import { beforeAll, expect, it } from "vitest";
import {
  openShare,
  prepareShareQr,
  shareUrl,
  verifyShareQr,
} from "./e2e-qr.mjs";
import { hasVision, vision } from "./paths.mjs";

const base = new URL("http://127.0.0.1:59123");
const id = `ds_${"T".repeat(32)}`;
const record = { id, share_url: `/s/${id}` };
const url = base.origin + record.share_url;

if (hasVision) beforeAll(prepareShareQr, 95000);

function pageWith(href, png) {
  return {
    getByRole: () => ({ getAttribute: async () => href }),
    getByAltText: () => ({
      waitFor: async () => {},
      evaluate: async () => png,
    }),
  };
}

it("拒绝外部地址、附加参数和指向其他设计的链接", async () => {
  for (const share_url of [
    "https://example.invalid/",
    `/s/${id}?x`,
    "/s/another",
  ]) {
    expect(() => shareUrl(base, { id, share_url })).toThrow("设计编号不一致");
  }
  await expect(
    verifyShareQr(pageWith(`${url}#other`), base, record),
  ).rejects.toThrow("页面只读链接与保存结果不一致");
});

it.skipIf(!hasVision)(
  "解码真实 PNG，拒绝可读但指向其他设计的二维码及损坏图片",
  async () => {
    // 与接口相同的制码参数；此编号在 OpenCV 4.14 默认定位器上会漏检。
    const png = execFileSync(
      "uv",
      [
        "run",
        "--offline",
        "--no-sync",
        "--project",
        vision,
        "python",
        "-c",
        'import segno, sys; segno.make_qr(sys.stdin.read(), error="m").save(sys.stdout.buffer, kind="png", scale=8, border=4)',
      ],
      { input: url, timeout: 10000 },
    ).toString("base64");
    await expect(verifyShareQr(pageWith(url, png), base, record)).resolves.toBe(
      url,
    );
    const other = id.replace("T", "U");
    const share_url = `/s/${other}`;
    await expect(
      verifyShareQr(pageWith(base.origin + share_url, png), base, {
        id: other,
        share_url,
      }),
    ).rejects.toThrow(/^二维码内容与只读链接不一致$/);
    await expect(
      verifyShareQr(pageWith(url, "AAAA"), base, record),
    ).rejects.toThrow("无法解码");
  },
  // 生成一张二维码，再分别检查正确链接、错误编号和损坏图片。
  60000,
);

it("元素定位和导航失败时不泄漏分享链接", async () => {
  const fail = async () => {
    throw Error(url);
  };
  const duplicate = { getByRole: () => ({ getAttribute: fail }) };
  await expect(verifyShareQr(duplicate, base, record)).rejects.toThrow(
    /^页面只读链接与保存结果不一致$/,
  );
  const hidden = { ...pageWith(url), getByAltText: () => ({ waitFor: fail }) };
  await expect(verifyShareQr(hidden, base, record)).rejects.toThrow(
    /^无法读取只读二维码像素，请检查图像和尺寸$/,
  );
  await expect(openShare({ goto: fail }, url)).rejects.toThrow(
    /^只读分享页打开失败或发生跳转$/,
  );
});
