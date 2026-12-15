// 本机运行，向预览库写入四款试样和位图等只读示例。识纹和创纹流程需等待对应模块合入。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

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
  await page.goto(new URL("/garment/demo", base).href);
  // 等待画布收到第一张贴图，不依赖渲染机器的固定延时。
  const painted = (p, selector) =>
    p.waitForFunction((sel) => {
      const canvas = document.querySelector(sel);
      if (!canvas || canvas.width === 300) return false;
      const probe = document.createElement("canvas");
      // 披肩的中心是空的，分区采样以免漏掉两侧的布面。
      probe.width = probe.height = 32;
      const ctx = probe.getContext("2d");
      ctx.drawImage(canvas, 0, 0, 32, 32);
      return ctx
        .getImageData(0, 0, 32, 32)
        .data.some((v, i) => i % 4 === 3 && v > 0);
    }, selector);
  await painted(page, ".g-model");
  await click("下一步");
  await page
    .locator(".g-guide")
    .getByText(/轻点布面/)
    .waitFor();
  await click("下一步");
  await click("知道了");
  await page.reload();
  await painted(page, ".g-model");
  await click("上手指南");
  await click("收起引导");
  await page.waitForFunction(() => {
    const thumbnails = document.querySelectorAll(".g-library img");
    return (
      thumbnails.length === 5 &&
      Array.from(thumbnails).every((img) => img.naturalWidth > 0)
    );
  });
  const choose = (name) => click(`使用纹样 ${name}`);
  const model = page.locator(".g-model");
  const bounds = await model.boundingBox();
  assert(bounds.width >= page.viewportSize().width * 0.95);
  const render = async () =>
    model.evaluate(async (canvas) => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return canvas.toDataURL();
    });
  const finishes = new Set([await render()]);
  for (const material of ["棉麻", "缎面", "织锦"]) {
    await click(material);
    finishes.add(await render());
  }
  assert.equal(finishes.size, 4, "四种面料应有不同的渲染结果");
  const frame = await page.locator(".g-frame").boundingBox();
  const tap = () =>
    page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  const beforeEdit = await render();
  await tap();
  const picker = page.locator(".g-picker");
  await picker.getByText("替换主纹区纹样", { exact: false }).waitFor();
  await picker.getByRole("button", { name: "地纹" }).click();
  const mapping = page.locator(".g-mapping select").first();
  assert.equal(await mapping.inputValue(), "ground");
  const ready = () =>
    page.locator(".g-head button:last-child:enabled").waitFor();
  await ready();
  assert((await render()) !== beforeEdit, "换纹后布面应更新");
  await click("撤销");
  assert.equal(await mapping.inputValue(), "main");
  await ready();
  assert((await render()) === beforeEdit, "撤销后布面应与换纹前一致");
  await tap();
  await picker.waitFor();
  await page.setViewportSize({ width: 1024, height: 690 });
  await picker.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1360, height: 900 });
  await click("放大");
  await click("平移");
  await page.mouse.move(bounds.width * 0.45, bounds.y + bounds.height * 0.45);
  const beforeMove = await model.screenshot();
  await page.mouse.down();
  await page.mouse.move(bounds.width * 0.45, bounds.y + bounds.height * 0.52);
  await page.mouse.up();
  assert.equal(await picker.count(), 0, "平移不应打开选纹面板");
  assert(!beforeMove.equals(await model.screenshot()), "平移未改变模型");
  await click("复位");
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
  for (const test of [
    "马面裙",
    "百褶裙",
    "长披肩",
    "方巾",
    ...(live ? ["方菱位图"] : []),
  ]) {
    const raster = test === "方菱位图";
    const name = raster ? "方巾" : test;
    await click(name);
    await click("织锦");
    await ready();
    // 取可见布面上的点，披肩中央有空隙，不能直接点击画布中心。
    const hit = await model.evaluate((canvas) => {
      const rect = canvas.getBoundingClientRect();
      const frame = document.querySelector(".g-frame").getBoundingClientRect();
      const probe = document.createElement("canvas");
      probe.width = canvas.width;
      probe.height = canvas.height;
      const ctx = probe.getContext("2d");
      ctx.drawImage(canvas, 0, 0);
      const y = frame.top + frame.height / 2;
      const row = ctx.getImageData(
        0,
        Math.floor(((y - rect.top) * canvas.height) / rect.height),
        canvas.width,
        1,
      ).data;
      const xs = [];
      for (let x = 0; x < canvas.width; x++)
        if (row[x * 4 + 3] > 240) xs.push(x);
      return {
        x:
          rect.left +
          (xs[Math.floor(xs.length / 4)] * rect.width) / canvas.width,
        y,
      };
    });
    await page.mouse.click(hit.x, hit.y);
    await picker.waitFor();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    for (const selector of [".g-pattern", ".g-size"]) {
      const panel = page.locator(selector);
      if (!(await panel.evaluate((el) => el.open)))
        await panel.locator("summary").click();
    }
    if (raster) {
      const file = page.locator(".g-load input");
      await file.setInputFiles(fixture("minimal-raster.json"));
      await page
        .getByRole("alert")
        .filter({ hasText: "diamond.png" })
        .waitFor();
      await choose(test);
      await page.getByText(/C004/).waitFor();
      await choose("回纹与团花");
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
        await choose("回纹与团花改稿");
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
    if (name !== "马面裙") {
      await page.getByLabel("作品名称").fill("");
      await page.getByLabel("设计说明").fill("");
    }
    if (name === "马面裙") {
      await page.getByLabel("作品名称").fill("烟青团花");
      await page.getByLabel("设计说明").fill("裙门留出主纹，褶间使用暖色。");
      await click("保存到本机");
      await page.getByText("查看已保存版本").waitFor();
    }
    await page.locator("dialog .dc-text").getByText(/织锦/).first().waitFor();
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
    await click("保存并生成只读链接");
    if (process.env.ACCESS_CODE) {
      await page.getByLabel("访问码").fill(process.env.ACCESS_CODE);
      await click("保存并生成只读链接");
    }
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
    await tab.locator(".dc-text").getByText(/织锦/).first().waitFor();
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
    assert.equal(
      await tab
        .locator("input,textarea,.dc-editor,.dc-share,.dc-card-actions button")
        .count(),
      0,
    );
    assert.equal(await tab.getByRole("navigation").count(), 0);
    const look = (name) =>
      tab.getByRole("button", { name, exact: true }).click();
    const readView = () => tab.locator(".dc-hero canvas").evaluate(image);
    await look("旋转作品");
    assert.notEqual((await readView()) === saved, true, "分享页旋转无效");
    await look("放大");
    await tab.getByText("125%").waitFor();
    await look("复位");
    assert((await readView()) === saved, "分享页复位未还原");
    // 方巾设计卡一直使用平面图，分享页默认展示立体波面。
    if (name === "方巾") await look("平面");
    assert(original === (await readView()), "分享页预览与原设计卡不一致");
    if (name === "马面裙") {
      await tab.getByText("烟青团花").waitFor();
      await tab.getByText("裙门留出主纹，褶间使用暖色。").waitFor();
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
      await choose("错行回纹与团花");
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
  await page.setViewportSize({ width: 390, height: 844 });
  await click("上手指南");
  await click("收起引导");
  await click("方巾");
  await ready();
  await page.locator(".g-model").scrollIntoViewIfNeeded();
  const phoneFrame = await page.locator(".g-frame").boundingBox();
  await page.mouse.click(
    phoneFrame.x + phoneFrame.width / 2,
    phoneFrame.y + phoneFrame.height / 2,
  );
  await picker.waitFor();
  const popup = await picker.boundingBox();
  assert(
    popup.x >= 0 &&
      popup.x + popup.width <= 390 &&
      popup.y >= 0 &&
      popup.y + popup.height <= 844,
    "手机分区选纹面板越界",
  );
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto(new URL("/card/demo", base).href);
  assert.equal(await page.getByRole("link", { name: "只读分享页" }).count(), 0);
  const items = page.locator(".dc-grid article");
  await items.nth(4).waitFor();
  assert.equal(await items.count(), 5, "分享已保存作品不应生成重复本机记录");
  const item = items.filter({ hasText: "马面裙" });
  const firstLink = await item.getByText("查看分享").getAttribute("href");
  await item.getByText("查看设计卡").click();
  await page.getByText("复制链接").waitFor();
  assert.equal(await page.getByLabel("作品名称").inputValue(), "烟青团花");
  await page.getByLabel("作品名称").fill("烟青团花·再版");
  await page.getByText("保存并继续编辑").click();
  await painted(page, ".g-model");
  assert.equal(
    await page
      .getByRole("button", { name: "织锦" })
      .getAttribute("aria-pressed"),
    "true",
  );
  await page.locator(".g-placement summary").click();
  assert.equal(
    await page.getByRole("slider", { name: /旋转/ }).inputValue(),
    "5",
  );
  await click("生成设计卡");
  assert.equal(await page.getByLabel("作品名称").inputValue(), "烟青团花·再版");
  assert.equal(
    await page.getByLabel("设计说明").inputValue(),
    "裙门留出主纹，褶间使用暖色。",
  );
  await page.goto(new URL("/card/demo", base).href);
  await items.nth(5).waitFor();
  await items.filter({ hasText: "再版" }).getByText("移除").click();
  await click("确认移除");
  await items.nth(5).waitFor({ state: "detached" });
  await page.goto(new URL(firstLink, base).href);
  await page.getByText("烟青团花", { exact: true }).waitFor();
  await page.goto(new URL("/s/local-123", base).href);
  await page.getByRole("alert").waitFor();
  console.log("本机作品保存、分享隔离、继续编辑及移除通过");
  // 契约示例不带 preview，保存后也能打开只读页并显示设计步骤。
  const demo = await readFile(
    resolve(
      import.meta.dirname,
      "../docs/contract-drafts/fixtures/design/demo.json",
    ),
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
  console.log("契约示例 design/demo.json 通过只读回显");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await rm(out, { recursive: true, force: true });
}
