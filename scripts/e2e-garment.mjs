// 本机运行，检查着纹和成册，向预览库写入四份只读示例。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = new URL(process.argv[2] ?? "http://127.0.0.1:5173");
assert(["127.0.0.1", "localhost"].includes(base.hostname), "仅连接本地预览");
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER || "msedge",
  headless: true,
});
const out = await mkdtemp(join(tmpdir(), "wen-garment-"));
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 900 },
  });
  const errors = [];
  async function localOnly(p) {
    p.on("pageerror", (err) => errors.push(err.message));
    await p.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      if (url.origin === base.origin) return route.continue();
      errors.push(`预览请求了外部资源 ${url.origin}`);
      return route.abort();
    });
  }
  await localOnly(page);
  page.setDefaultTimeout(8000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const saveUrl = new URL("/api/designs", base).href;
  async function save() {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === saveUrl && r.request().method() === "POST",
      ),
      click("保存并生成只读链接"),
    ]);
    if (response.ok()) {
      const { id } = await response.json();
      const expected = { ...response.request().postDataJSON(), id };
      const actual = await page.request.get(
        new URL(`/api/designs/${id}`, base).href,
      );
      assert.equal(actual.status(), 200);
      assert(
        isDeepStrictEqual(await actual.json(), expected),
        "只读分享未原样保存设计",
      );
    }
    return response.status();
  }
  let prompts = 0;
  await page.goto(new URL("/garment/demo", base).href);
  // 等待画布收到第一张贴图，不依赖渲染机器的固定延时。
  const painted = (p, selector) =>
    p.waitForFunction((sel) => {
      const canvas = document.querySelector(sel);
      if (!canvas || canvas.width === 300) return false;
      const probe = document.createElement("canvas");
      probe.width = probe.height = 1;
      const ctx = probe.getContext("2d");
      ctx.drawImage(canvas, 0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3] > 0;
    }, selector);
  await painted(page, ".g-model");
  await click("全屏");
  await click("退出全屏");
  await click("侧面");
  const slider = page.locator(".g-motion input");
  await slider.press("Home");
  await page.getByText("0%", { exact: true }).waitFor();
  const closed = await page.locator(".g-model").screenshot();
  await slider.press("End");
  await page.locator(".g-motion").getByText("100%", { exact: true }).waitFor();
  const opened = await page.locator(".g-model").screenshot();
  assert(!opened.equals(closed), "开合未改变模型");
  await click("摆动");
  await click("停止摆动");
  await click("青黛");
  const live = await page.getByLabel("纹谱来源").count();
  assert(live, "着纹页缺少纹谱来源选择");
  const fixture = (name) =>
    resolve(import.meta.dirname, "../contracts/fixtures/wenpu", name);
  const diamond = await readFile(fixture("diamond.png"));
  const dataUrl = `data:image/png;base64,${diamond.toString("base64")}`;
  for (const test of ["马面裙", "方巾", ...(live ? ["方菱位图"] : [])]) {
    const raster = test === "方菱位图";
    const name = raster ? "方巾" : test;
    await click(name);
    if (raster) {
      const file = page.locator(".g-load input");
      await file.setInputFiles(fixture("minimal-raster.json"));
      await page
        .getByRole("alert")
        .filter({ hasText: "diamond.png" })
        .waitFor();
      await page.getByLabel("纹谱来源").selectOption({ label: test });
      await page.getByText(/C004/).waitFor();
      await page.getByLabel("纹谱来源").selectOption("");
      await page.getByText(/C004/).waitFor({ state: "hidden" });
      await file.setInputFiles([
        {
          name: "minimal-raster.json",
          mimeType: "application/json",
          buffer: await readFile(fixture("minimal-raster.json")),
        },
        { name: "diamond.png", mimeType: "image/png", buffer: diamond },
        { name: "unused.png", mimeType: "image/png", buffer: diamond },
      ]);
      await page.getByText(/C004/).waitFor();
      await click("绛雪");
      await page
        .locator(".g-palette[aria-pressed=true]")
        .filter({ hasText: "绛雪" })
        .waitFor();
      await click("青黛");
      await page
        .locator(".g-palette[aria-pressed=true]")
        .filter({ hasText: "青黛" })
        .waitFor();
    } else if (live) {
      const file = page.locator(".g-load input");
      await file.setInputFiles({
        name: "invalid.json",
        mimeType: "application/json",
        buffer: Buffer.from("{}"),
      });
      await page.locator(".g-source [role=alert]").waitFor();
      await file.setInputFiles(
        resolve(
          import.meta.dirname,
          "../contracts/fixtures/wenpu/multi-layer.json",
        ),
      );
      await page.getByText("花回尺寸 80 × 80 mm").waitFor();
      if (name === "马面裙") {
        await page
          .getByLabel("纹谱来源")
          .selectOption({ label: "回纹与团花改稿" });
        await page.getByText("花回尺寸 120 × 80 mm").waitFor();
      }
    }
    await painted(page, ".g-model");
    await page.locator(".g-mapping select").first().selectOption("inner");
    await click("一键配套");
    assert.equal(
      await page.locator(".g-mapping select").first().inputValue(),
      "main",
    );
    const summary = page.locator(".g-placement summary");
    if (!(await page.locator(".g-placement").evaluate((el) => el.open)))
      await summary.click();
    const rotate = page.getByRole("slider", { name: /旋转/ });
    await rotate.press("ArrowRight");
    assert.equal(await rotate.inputValue(), "5");
    await click("撤销");
    assert.equal(await rotate.inputValue(), "0");
    await rotate.press("ArrowRight");
    await page.getByRole("slider", { name: /水平偏移/ }).press("ArrowRight");
    await click("生成设计卡");
    await painted(page, "dialog canvas");
    const waiting = page.waitForEvent("download");
    await click("下载设计卡 PNG");
    const poster = await waiting;
    const posterPath = join(out, poster.suggestedFilename());
    await poster.saveAs(posterPath);
    execFileSync(
      process.execPath,
      [resolve(import.meta.dirname, "e2e-metadata.mjs"), posterPath],
      { stdio: "inherit" },
    );
    const png = await readFile(posterPath);
    assert.equal(png.readUInt32BE(16), 1920);
    assert.equal(png.readUInt32BE(20), 1350);
    // 同一标签页会复用访问码，等到服务明确拒绝后再检查输入框。
    let status = await save();
    if (status === 401 || status === 403) {
      assert(process.env.ACCESS_CODE, "请为本机测试设置 ACCESS_CODE");
      const input = page.locator("dialog").getByLabel("访问码");
      await input.waitFor({ state: "visible" });
      // Playwright 的 fill 错误可能包含实参，不把访问码写进日志。
      try {
        await input.fill(process.env.ACCESS_CODE);
      } catch {
        throw Error("无法填写访问码");
      }
      prompts++;
      status = await save();
    }
    assert.equal(status, 200, "未能保存试样");
    const link = await page.getByText("查看只读设计卡").getAttribute("href");
    assert.equal(new URL(link).origin, base.origin);
    if (raster) {
      const id = new URL(link).pathname.split("/").at(-1);
      const record = await (
        await page.request.get(new URL(`/api/designs/${id}`, base).href)
      ).json();
      assert.deepEqual(record.preview.attachments, { "diamond.png": dataUrl });
      assert.equal(record.wenpus.original.motifs.diamond.href, "diamond.png");
      console.log("方菱位图本机分享", link);
    }
    const qr = page.getByAltText("只读设计卡二维码");
    await qr.evaluate((image) => image.decode());
    assert((await qr.evaluate((image) => image.naturalWidth)) > 100);
    const tab = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await localOnly(tab);
    await tab.goto(link);
    await tab.getByText(`青黛 · ${name}`).waitFor({ timeout: 6000 });
    await painted(tab, ".dc-hero canvas");
    if (live)
      await tab
        .getByText(
          raster ? /方菱位图/ : name === "马面裙" ? /自绘回纹/ : /菱花叠纹/,
        )
        .first()
        .waitFor({ timeout: 5000 });
    const image = (el) => el.toDataURL();
    const original = await page.locator("dialog canvas").evaluate(image);
    const saved = await tab.locator(".dc-hero canvas").evaluate(image);
    if (original !== saved) {
      assert.equal(name, "马面裙", "平面预览与原设计卡不一致");
      // Edge 的两个 3D 上下文偶有个位数像素的舍入差。尺寸与透明度仍须完全一致。
      const diff = await tab.evaluate(
        async (urls) => {
          const [a, b] = await Promise.all(
            urls.map(async (url) => {
              const img = new Image();
              img.src = url;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext("2d");
              ctx.drawImage(img, 0, 0);
              return ctx.getImageData(0, 0, img.width, img.height);
            }),
          );
          if (a.width !== b.width || a.height !== b.height)
            throw Error("预览尺寸不一致");
          let changed = 0;
          let max = 0;
          for (let i = 0; i < a.data.length; i += 4) {
            if (a.data[i + 3] !== b.data[i + 3])
              throw Error("预览透明度不一致");
            const d = Math.max(
              Math.abs(a.data[i] - b.data[i]),
              Math.abs(a.data[i + 1] - b.data[i + 1]),
              Math.abs(a.data[i + 2] - b.data[i + 2]),
            );
            if (d) changed++;
            max = Math.max(max, d);
          }
          return { changed, max, total: a.width * a.height };
        },
        [original, saved],
      );
      console.log("马面裙 3D 预览逐像素差异", diff);
      assert(
        diff.max <= 1 && diff.changed * 10000 <= diff.total,
        "分享页 3D 预览差异过大",
      );
    }
    assert.equal(await tab.evaluate(() => document.body.scrollWidth), 390);
    await tab.close();
    await click("关闭");
    await click("2D 排布");
    await painted(page, ".g-sheet canvas");
    for (const format of ["PNG", raster ? "SVG（含位图）" : "矢量 SVG"]) {
      const wait = page.waitForEvent("download");
      await click(format);
      const file = await wait;
      const path = join(out, file.suggestedFilename());
      await file.saveAs(path);
      execFileSync(
        process.execPath,
        [resolve(import.meta.dirname, "e2e-metadata.mjs"), path],
        { stdio: "inherit" },
      );
      if (raster && format === "PNG") {
        // 方巾中央的 360 mm 圆章。对照方菱原图，跳过被圆形遮罩裁掉的边角。
        const errors = await page.evaluate(
          async ([source, output]) => {
            async function pixels(url) {
              const img = new Image();
              img.src = url;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.width;
              canvas.height = img.height;
              const ctx = canvas.getContext("2d");
              ctx.drawImage(img, 0, 0);
              return (x, y) => ctx.getImageData(x, y, 1, 1).data;
            }
            const original = await pixels(source);
            const rendered = await pixels(output);
            let mismatch = 0;
            for (let y = 0; y < 16; y++)
              for (let x = 0; x < 16; x++) {
                if (Math.hypot(x - 7.5, y - 7.5) > 7) continue;
                const pixel = rendered(520 + 45 * x + 22, 520 + 45 * y + 22);
                if (
                  original(x, y).some(
                    (value, c) => Math.abs(value - pixel[c]) > 10,
                  )
                )
                  mismatch++;
              }
            return mismatch;
          },
          [
            dataUrl,
            "data:image/png;base64," +
              (await readFile(path)).toString("base64"),
          ],
        );
        assert.equal(errors, 0, "方巾中央位图与原图不一致");
      }
      if (format !== "PNG") {
        const svg = await readFile(path, "utf8");
        if (raster) {
          assert(svg.includes(dataUrl));
          assert.doesNotMatch(svg, /diamond\.png|unused\.png/);
        } else {
          assert.match(svg, /<path /);
          assert.doesNotMatch(svg, /<image|data:/);
        }
      }
    }
    if (name === "马面裙") {
      await page.getByRole("slider", { name: /面料幅宽/ }).press("Home");
      await page.getByText(/G003/).waitFor();
      assert(await page.getByRole("button", { name: "PNG" }).isDisabled());
      await click("重置参数");
      // S005：带饰周期排不满横襕时禁止导出，采用建议带高后恢复。
      await page
        .getByLabel("纹谱来源")
        .selectOption({ label: "错行回纹与团花" });
      await page.getByText(/S005/).first().waitFor();
      assert(await page.getByRole("button", { name: "PNG" }).isDisabled());
      await click("按建议调整带高");
      await page.getByText("✓ 尺寸检查通过").waitFor();
      await page
        .locator(".g-export button:enabled", { hasText: "PNG" })
        .waitFor();
      await click("重置参数");
      await click("青黛");
    }
    console.log(test, "通过模型、保存、只读回显和文件检查");
  }
  // 契约示例不带 preview，保存后也能打开只读页并显示设计步骤。
  const demo = await readFile(
    resolve(import.meta.dirname, "../contracts/fixtures/design/demo.json"),
  );
  const response = await page.request.post(new URL("/api/designs", base).href, {
    data: demo,
    headers: {
      "Content-Type": "application/json",
      ...(process.env.ACCESS_CODE
        ? { "X-Access-Code": process.env.ACCESS_CODE }
        : {}),
    },
  });
  assert(response.ok(), await response.text());
  const shared = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await localOnly(shared);
  await shared.goto(new URL((await response.json()).share_url, base).href);
  await shared.getByText("松烟 · 马面裙").waitFor({ timeout: 6000 });
  await painted(shared, ".dc-hero canvas");
  await shared.getByText("设计步骤").click();
  await shared.getByText(/示例排布/).waitFor();
  await shared.close();
  console.log(
    "契约示例 design/demo.json 通过只读回显，页面填写访问码次数",
    prompts,
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await rm(out, { recursive: true, force: true });
}
