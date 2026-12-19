// 只从 e2e-offline.py 启动。每个设计有独立会话，分享页另用无本机数据的上下文。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdtemp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { openShare, verifyShareQr } from "./e2e-qr.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = new URL(process.argv[2]);
assert(
  base.protocol === "http:" &&
    base.hostname === "127.0.0.1" &&
    base.port &&
    !base.username &&
    !base.password,
);
const rounds = Number(process.argv[3]);
const code = process.env.ACCESS_CODE;
assert(code && [1, 2].includes(rounds));
const points = [
  // 用色块内部的点，避免缩放后鼠标坐标取整落到底色上。
  [69767, 89, 118],
  [69766, 132, 153],
  [39740, 20, 33],
  [44121, 15, 55],
  [70998, 107, 77],
];
const dir = await mkdtemp(join("var", "flow-"));
console.log("五步联排记录", dir);
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER || "msedge",
  headless: true,
});
const ids = new Set();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const current = (page, id) =>
  page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    `wenaissance:v0.1:design:${id}`,
  );
// 生成设计卡才会保存试样。回到着纹页后刷新，不再制卡，避免覆盖待验的方案。
async function reloadGarment(page, id) {
  const saved = await current(page, id);
  assert.equal(saved.outfit.params.preview.open, 100);
  assert.equal(saved.outfit.params.workbench.slot, "main");
  await link(page, "继续着纹").click();
  const source = page.getByLabel("纹谱来源");
  await source.waitFor();
  await page.reload();
  assert.equal(new URL(page.url()).pathname, `/garment/${id}`);
  assert.equal(await source.inputValue(), "custom");
  assert.equal(await page.locator(".g-motion input").inputValue(), "100");
  assert(
    isDeepStrictEqual(await current(page, id), saved),
    "刷新着纹页改写了已保存的设计",
  );
  await page.goBack();
  await page.waitForURL((url) => url.pathname === `/card/${id}`);
}

// 用同一设计反复制卡，核对轮换槽位、独立试样以及已经发出的快照。
async function revisions(page, id, firstUrl) {
  const resume = async () => {
    await link(page, "继续着纹").click();
    await page.getByLabel("纹谱来源").waitFor();
  };
  const publish = async () => {
    await button(page, "生成设计卡").click();
    const send = button(page, "保存并生成只读链接");
    await send.waitFor();
    const saved = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/designs",
    );
    await send.click();
    const response = await saved;
    assert.equal(response.status(), 200);
    await link(page, "查看只读设计卡").waitFor();
    const body = await (
      await page.request.get(
        new URL(`/api/designs/${(await response.json()).id}`, base).href,
      )
    ).json();
    assert.deepEqual(Object.keys(body.wenpus).sort(), [
      "border",
      "ground",
      "inner",
      "main",
    ]);
    return body;
  };
  await resume();
  await page.getByLabel("纹谱来源").selectOption("");
  await button(page, "绛雪").click();
  const inner = page.getByRole("combobox", { name: "里纹", exact: true });
  await inner.selectOption("ground");
  const second = await publish();
  assert.equal(second.outfit.patterns.inner, "ground");
  await resume();
  await page.reload();
  assert.equal(await inner.inputValue(), "ground");
  assert.equal(await button(page, "绛雪").getAttribute("aria-pressed"), "true");
  const third = await publish();
  assert.deepEqual(third.wenpus, second.wenpus);
  await resume();
  await button(page, "一键配套").click();
  const paired = await publish();
  assert.equal(paired.outfit.patterns.inner, "inner");
  assert.deepEqual(paired.wenpus.inner, second.wenpus.inner);
  const original = await (
    await page.request.get(
      new URL(
        `/api/designs/${new URL(firstUrl).pathname.split("/").at(-1)}`,
        base,
      ).href,
    )
  ).json();
  assert(original.wenpus.original);
  assert.equal((await current(page, id)).outfit.params.workbench, null);
  console.log("连续制卡、里纹复原和首版快照隔离通过");
}

async function staleCard(page, id) {
  await link(page, "创纹").click();
  await button(page, "轮换色序").click();
  await link(page, "结果").click();
  const reapply = link(page, "用当前纹谱重新着纹");
  await reapply.waitFor();
  assert.equal(await link(page, "查看设计卡").count(), 0);
  await page.goto(new URL(`/card/${id}`, base).href);
  await reapply.waitFor();
  assert.equal(await button(page, "保存并生成只读链接").count(), 0);
  await reapply.click();
  await button(page, "生成设计卡").click();
  await button(page, "下载设计卡 PNG").waitFor();
  assert.equal(new URL(page.url()).pathname, `/card/${id}`);
  console.log("改稿后拦截旧卡并重新着纹通过");
}

function browserSession() {
  const events = [];
  let shares = 0;
  async function open(width, height) {
    const tab = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    tab.setDefaultTimeout(15000);
    tab.on("pageerror", (err) => events.push(err.message));
    await tab.route(/^https?:/, (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== base.origin) {
        events.push(`外部请求 ${url.hostname}`);
        return route.abort();
      }
      if (req.method() === "GET" && req.headers()["x-access-code"])
        events.push("GET 携带访问码");
      if (req.method() === "POST" && url.pathname === "/api/designs") shares++;
      if (req.url().includes(code) || req.postDataBuffer()?.includes(code))
        events.push("请求内容含访问码");
      return route.continue();
    });
    return tab;
  }
  return {
    open,
    events,
    get shares() {
      return shares;
    },
  };
}

async function downloadCard(page, name) {
  const output = join(dir, name);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "下载设计卡 PNG").click(),
  ]);
  await download.saveAs(output);
  const png = await readFile(output);
  assert.equal(png.readUInt32BE(16), 1920);
  assert.equal(png.readUInt32BE(20), 1350);
  assert(!png.includes(code));
  return { output, png };
}

async function saveCard(page) {
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/designs",
    ),
    button(page, "保存并生成只读链接").click(),
  ]);
  assert.equal(res.status(), 200);
  return res.json();
}

async function readOnly(viewer, record, url) {
  const [saved] = await Promise.all([
    viewer.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === `/api/designs/${record.id}`,
    ),
    openShare(viewer, url),
  ]);
  assert.equal(saved.status(), 200, "独立会话读取设计失败");
  const shared = await saved.json();
  assert(shared.id === record.id, "独立会话读到的不是刚保存的设计");
  assert(!JSON.stringify(shared).includes(code));
  assert(!JSON.stringify(shared).includes("/files/"), "分享残留解纹内部地址");
  await viewer.locator(".dc-hero canvas").waitFor();
  assert.equal(await viewer.evaluate(() => localStorage.length), 0);
  assert.equal(await link(viewer, "继续着纹").count(), 0);
  assert.equal(await button(viewer, "保存并生成只读链接").count(), 0);
  return shared;
}

// 用独立的镜像与滑移拼出 p2mg，不从解纹响应倒推期望群。
async function bandImage(page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 96 * 6;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    let seed = 912;
    for (let y = 0; y < 36; y += 3) {
      for (let x = 0; x < 48; x += 3) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        ctx.fillStyle = `#${(seed >>> 8).toString(16).padStart(6, "0")}`;
        for (const pos of [x, 93 - x]) {
          for (let start = 0; start < canvas.width; start += 96) {
            ctx.fillRect(start + pos, y, 3, 3);
            ctx.fillRect(start + ((pos + 48) % 96), 69 - y, 3, 3);
          }
        }
      }
    }
    return canvas.toDataURL();
  });
  return {
    name: "band.png",
    mimeType: "image/png",
    buffer: Buffer.from(url.split(",")[1], "base64"),
  };
}

async function verifyBand() {
  const session = browserSession();
  const page = await session.open(1360, 900);
  const click = (name) => button(page, name).click();
  const band = (w) => w.layers.find((l) => l.type === "frieze");
  let viewer;
  try {
    await page.goto(new URL("/analyze", base).href);
    await page
      .getByLabel("选择图片", { exact: true })
      .setInputFiles(await bandImage(page));
    await page.getByAltText("待解纹的图片").evaluate((img) => img.decode());
    await click("开始解纹");
    try {
      await page.getByLabel("访问码", { exact: true }).fill(code);
    } catch {
      throw Error("访问码输入框不可用");
    }
    await click("继续");
    await page.getByLabel("带饰转正后连续三个周期").waitFor();
    await click("生成纹谱");
    await page.waitForURL(/\/workbench\/ds_/);
    const id = new URL(page.url()).pathname.split("/").at(-1);
    const draft = await current(page, id);
    assert.equal(draft.source.analysis.composition, "frieze");
    assert.equal(band(draft.wenpus.main).group, "p2mg");
    await page.reload();
    await click("去着纹");
    await page.waitForURL((url) => url.pathname === `/garment/${id}`);
    await button(page, "按建议调整带高").waitFor();
    assert(await button(page, "生成设计卡").isDisabled());
    await click("按建议调整带高");
    await click("生成设计卡");
    await page.waitForURL((url) => url.pathname === `/card/${id}`);
    await button(page, "下载设计卡 PNG").waitFor();
    await page.reload();
    await downloadCard(page, "band.png");
    assert.equal(session.shares, 0);
    const record = await saveCard(page);
    const url = await verifyShareQr(page, base, record);
    viewer = await session.open(390, 844);
    const shared = await readOnly(viewer, record, url);
    assert.equal(band(shared.wenpus.original).group, "p2mg");
    assert.equal(session.shares, 1);
    assert.deepEqual(session.events, []);
    console.log("p2mg 带饰、按建议调整带高、制卡导出和跨会话扫码回读通过");
  } finally {
    await viewer?.close();
    await page.close();
  }
}

async function run(round, [met, x, y]) {
  let started = Date.now();
  const result = {
    round,
    met,
    browser: browser.version(),
    mode: "离线缓存",
    step: "识纹",
    accessPrompts: 0,
  };
  const session = browserSession();
  const { open, events } = session;
  const page = await open(1360, 900);
  const click = (name) => button(page, name).click();
  let viewer;
  try {
    if (round === 1 && met === 69767) {
      await page.goto(base.href);
      await page.getByRole("navigation", { name: "主导航" }).waitFor();
      const scripts = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .filter((item) => new URL(item.name).pathname.endsWith(".js"))
          .map((item) => ({
            path: new URL(item.name).pathname,
            bytes: item.decodedBodySize,
          })),
      );
      assert(scripts.length > 0);
      console.log("首页脚本（未压缩字节）", scripts);
      started = Date.now();
    }
    await page.goto(new URL("/analyze", base).href);
    await click("试用精选图");
    await page
      .locator(".az-sample")
      .filter({ hasText: String(met) })
      .click();
    await click("开始识纹");
    try {
      await page.getByLabel("访问码", { exact: true }).fill(code);
    } catch {
      throw Error("访问码输入框不可用");
    }
    result.accessPrompts++;
    await click("继续");
    const knowledge = page.locator(".az-knowledge");
    await knowledge.waitFor();
    assert.match(await knowledge.textContent(), /AI 生成/);
    await page.locator(".az-artifacts img").nth(4).waitFor();
    await page
      .locator(".az-artifacts img")
      .evaluateAll((items) => Promise.all(items.map((img) => img.decode())));
    assert.equal(await page.locator(".az-artifacts a").count(), 5);
    result.step = "解纹";
    await click("开始解纹");
    await button(page, "播放 X 光").waitFor();
    for (const name of ["循环单元", "证据图"])
      await page
        .getByAltText(name, { exact: true })
        .first()
        .evaluate((img) => img.decode());
    await click("播放 X 光");
    for (let n = 1; n < 7; n++) await click("下一步");
    await page.locator(".az-xray pre").waitFor();
    await click("收起 X 光");
    const image = page.locator(".az-motif-surface img");
    const point = await image.evaluate(
      async (img, [px, py]) => {
        await img.decode();
        return {
          x: ((px + 0.5) * img.width) / img.naturalWidth,
          y: ((py + 0.5) * img.height) / img.naturalHeight,
        };
      },
      [x, y],
    );
    const picked = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith("/motif"),
    );
    await image.click({ position: point });
    const response = await picked;
    assert.equal(response.status(), 200, "点选母题失败");
    result.point = response.request().postDataJSON();
    result.motif = (await response.json()).svg ? "矢量" : "位图";
    await page.locator(".az-motif-list li").waitFor();
    await click("生成纹谱");
    await page.waitForURL(/\/workbench\/ds_/);
    result.step = "创纹";
    const id = new URL(page.url()).pathname.split("/").at(-1);
    assert(id !== "ds_demo" && !ids.has(id));
    ids.add(id);
    result.design = id;
    const draft = await current(page, id);
    assert.equal(draft.source.analysis.source.id, `met:${met}`);
    assert.equal(draft.source.analysis.motifs.length, 1);
    assert(
      draft.source.analysis.warnings.some((w) => w.includes("使用缓存结果")),
      "请先预热解纹缓存",
    );
    assert.equal(draft.recognition.image.id, draft.source.analysis.image.id);
    assert(
      draft.steps.some(
        (s) =>
          s.model === draft.recognition.model.name &&
          s.note.includes("命中缓存"),
      ),
    );
    if (met === 69767) {
      await page.getByRole("tab", { name: "AI 对话" }).click();
      await page.getByLabel("改纹指令").fill("将主纹改为青色");
      const reply = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/llm/chat",
      );
      await click("发送");
      // 此处只验访问码和离线降级，不把固定回复记作模型实推。
      const response = await reply;
      assert.equal(response.status(), 503);
      assert.equal((await response.json()).error.code, "llm_not_configured");
      assert.deepEqual(
        (await current(page, id)).wenpus.main,
        draft.wenpus.main,
      );
      await page.reload();
    }
    await click("轮换色序");
    const edited = await current(page, id);
    assert.notDeepEqual(edited.wenpus.main.palette, draft.wenpus.main.palette);
    await page.reload();
    await button(page, "去着纹").waitFor();
    assert.deepEqual((await current(page, id)).wenpus.main, edited.wenpus.main);
    result.step = "着纹";
    if (round === 1) await click("去着纹");
    else await link(page, "着纹").click();
    await page.waitForURL(
      (url) =>
        url.pathname === `/garment/${id}` &&
        url.searchParams.get("slot") === "main",
    );
    await page.locator(".g-motion input").press("End");
    await page
      .locator(".g-motion")
      .getByText("100%", { exact: true })
      .waitFor();
    await click("2D 排布");
    await page.locator(".g-sheet canvas").waitFor();
    await click("生成设计卡");
    await page.waitForURL((url) => url.pathname === `/card/${id}`);
    result.step = "着纹方案刷新恢复";
    await reloadGarment(page, id);
    result.garmentReload = true;
    result.step = "成册";
    await button(page, "下载设计卡 PNG").waitFor();
    await page.reload();
    const summary = `识纹 · AI 生成 · ${draft.recognition.model.name}`;
    await page.getByText(summary, { exact: false }).first().waitFor();
    const { output, png } = await downloadCard(page, `${round}-${met}.png`);
    assert(png.includes(summary));
    execFileSync(process.execPath, ["scripts/e2e-metadata.mjs", output]);
    assert.equal(session.shares, 0);
    const record = await saveCard(page);
    result.step = "解码只读设计卡二维码";
    const url = await verifyShareQr(page, base, record);
    result.qrMatches = true;
    assert(!JSON.stringify(await current(page, id)).includes(code));
    result.step = "跨会话只读分享";
    viewer = await open(390, 844);
    const shared = await readOnly(viewer, record, url);
    assert.equal(shared.recognition.model.name, draft.recognition.model.name);
    assert.equal(
      shared.recognition.out_of_taxonomy,
      draft.recognition.out_of_taxonomy,
    );
    assert(!shared.recognition.rationale);
    await viewer.getByText(summary, { exact: false }).first().waitFor();
    assert.equal(session.shares, 1);
    result.elapsedMs = Date.now() - started;
    if (met === 69767) {
      result.step = "连续制卡复验";
      if (round === 1) await revisions(page, id, url);
      else await staleCard(page, id);
    }
    assert.deepEqual(events, []);
    result.step = "通过";
    result.png = output;
  } catch (error) {
    console.error(
      "失败位置",
      met,
      result.step,
      new URL(page.url()).pathname,
      events,
    );
    console.error(await page.locator('[role="alert"]').allTextContents());
    throw error;
  } finally {
    result.elapsedMs ??= Date.now() - started;
    console.log(result);
    await appendFile(join(dir, "runs.jsonl"), `${JSON.stringify(result)}\n`);
    await viewer?.close();
    await page.close();
  }
}
try {
  await verifyBand();
  for (let n = 1; n <= rounds; n++)
    for (const entry of points) await run(n, entry);
  console.log("连续通过", ids.size, "次五步联排");
} finally {
  await browser.close();
}
