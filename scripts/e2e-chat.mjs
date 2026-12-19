// 仅从 e2e-chat.py 启动。识纹和解纹使用精选图缓存，对话由本机模型实推。
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { openShare, verifyShareQr } from "./e2e-qr.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = new URL(process.argv[2]);
const model = process.argv[3];
const natural = process.argv[4] === "--natural";
const code = process.env.E2E_CHAT_CODE;
process.env.E2E_CHAT_CODE = "";
assert(
  base.protocol === "http:" &&
    base.hostname === "127.0.0.1" &&
    base.port &&
    !base.username &&
    !base.password,
);
assert(code && /^[0-9a-f]{36}$/.test(code) && model);
const dir = await mkdtemp(join("var", "chat-"));
const report = {
  model,
  input: "met:69767",
  recognition: "cache",
  analysis: "cache",
  chat: "local-llama-server",
  promptedConflict: !natural,
  discardFormatExample: !natural,
  ...(natural ? { adopted: [] } : {}),
  rounds: [],
  passed: false,
};
console.log("本机对话联排记录", dir);
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER || "msedge",
});
const problems = [];
const responses = [];
let shares = 0;
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function open(width, height) {
  const tab = await browser.newPage({
    viewport: { width, height },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  tab.setDefaultTimeout(20000);
  tab.on("pageerror", () => problems.push("页面运行错误"));
  await tab.route(/^https?:/, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== base.origin) {
      problems.push("外部请求");
      return route.abort();
    }
    if (req.method() === "GET" && req.headers()["x-access-code"])
      problems.push("GET 携带访问码");
    if (req.method() === "POST" && url.pathname === "/api/designs") shares++;
    if (req.url().includes(code) || req.postDataBuffer()?.includes(code))
      problems.push("请求内容含访问码");
    return route.continue();
  });
  tab.on("response", (r) => {
    if (new URL(r.url()).pathname === "/api/llm/chat") responses.push(r);
  });
  return tab;
}

async function generate(page) {
  const click = (name) => button(page, name).click();
  await page.goto(new URL("/analyze", base).href);
  await click("试用精选图");
  await page.locator(".az-sample").filter({ hasText: "69767" }).click();
  await click("开始识纹");
  try {
    await page.getByLabel("访问码", { exact: true }).fill(code);
  } catch {
    throw Error("无法输入测试访问码");
  }
  await click("继续");
  await page.locator(".az-knowledge").waitFor();
  await click("开始解纹");
  await button(page, "播放 X 光").waitFor();
  const image = page.locator(".az-motif-surface img");
  const point = await image.evaluate(async (img) => {
    await img.decode();
    return {
      x: (89.5 * img.width) / img.naturalWidth,
      y: (118.5 * img.height) / img.naturalHeight,
    };
  });
  await image.click({ position: point });
  await page.locator(".az-motif-list li").waitFor();
  await click("生成纹谱");
  await page.waitForURL(/\/workbench\/ds_/);
  return new URL(page.url()).pathname.split("/").at(-1);
}

// 将冲突的首轮操作作为用户输入，仅用于重现诊断。不注入任何响应。
const operations = (group) => [
  { op: "set_group", layer: "motifs", group },
  ...(group === "p2"
    ? []
    : [{ op: "set_centered", layer: "motifs", centered: true }]),
];
const conflict = JSON.stringify({ ops: operations("pg") });

async function submit(page, instruction) {
  const start = responses.length;
  await page.getByLabel("改纹指令").fill(instruction);
  await button(page, "发送").click();
  const reply = page
    .locator(".wb-reply")
    .filter({ hasText: /通过 · 等待采用|已回滚|请求中断|纹谱没有变化/ });
  await page.locator(".wb-request").filter({ hasText: instruction }).waitFor();
  await reply
    .or(page.locator(".wb-reply + [role=alert]"))
    .first()
    .waitFor({ timeout: 380000 });
  const attempts = responses.slice(start);
  const rounds = page.locator(".wb-round");
  console.log(
    report.step,
    attempts.map((r) => r.status()),
  );
  assert(attempts.length >= 1 && attempts.length <= 4);
  assert.equal(
    await rounds.count(),
    attempts.length,
    "界面轮数和真实请求数不符",
  );
  return { attempts, rounds, reply };
}

async function verifyResponse(res, instruction) {
  const req = res.request();
  const body = req.postDataJSON();
  assert(req.headers()["x-access-code"] === code);
  assert.equal(body.model, "text");
  assert(
    body.messages.some((m) => m.role === "user" && m.content === instruction),
  );
  assert(
    body.messages.every(
      (m) =>
        typeof m.content === "string" && !m.content.includes("data:image/"),
    ),
  );
  assert.equal(res.status(), 200);
  const data = await res.json();
  assert.equal(data.model, model);
  const raw = data.choices[0].message.content;
  assert(raw && data.usage.completion_tokens > 0);
  return { data, body, raw };
}

async function propose(page, instruction, scenario) {
  const { attempts, rounds, reply } = await submit(page, instruction);
  let previous;
  if (scenario === "rollback") assert.equal(attempts.length, 4);
  if (scenario === "repair") assert(attempts.length >= 2, "未触发检查器重试");
  for (const [index, res] of attempts.entries()) {
    const { data, body, raw } = await verifyResponse(res, instruction);
    const round = rounds.nth(index);
    const failed =
      (await round.locator(".wb-round-number").getAttribute("data-failed")) ===
      "true";
    const s001 = (await round.textContent()).includes("S001");
    const group =
      scenario === "discard"
        ? "p2"
        : scenario === "rollback" || index < attempts.length - 1
          ? "pg"
          : "p1";
    report.rounds.push({
      scenario,
      round: index + 1,
      failed,
      s001,
      tokens: data.usage.completion_tokens,
    });
    assert.equal(await round.locator(".wb-model").textContent(), model);
    const ops = JSON.parse(raw).ops;
    if (Array.isArray(ops) && !same(ops, operations(group))) {
      report.rounds.at(-1).unexpected = ops.map((op) => ({
        operation: ["set_group", "set_centered"].includes(op?.op)
          ? op.op
          : "other",
        motifs: op?.layer === "motifs",
        groupMatches: op?.group === group,
      }));
    }
    assert(same(ops, operations(group)), `模型未返回预期的 ${group} 操作`);
    assert(
      same(JSON.parse(await round.locator(".wb-json pre").textContent()), ops),
      "界面操作与模型原文不符",
    );
    assert.equal(failed, group === "pg");
    assert.equal(s001, failed);
    report.rounds.at(-1).group = group;
    if (previous?.s001) {
      assert(
        body.messages.some(
          (m) => m.role === "assistant" && m.content === previous.raw,
        ),
      );
      assert(
        body.messages.some(
          (m) =>
            m.role === "user" &&
            m.content.startsWith("【检查器诊断】上轮候选") &&
            m.content.includes("S001"),
        ),
      );
    }
    previous = { raw, s001 };
  }
  assert(
    (await reply.textContent()).includes(
      scenario === "rollback" ? "已回滚" : "通过 · 等待采用",
    ),
  );
}

async function verifyCard(page) {
  await page.locator("summary").filter({ hasText: "设计步骤" }).click();
  await page
    .getByText(`AI · ${model} · 对话改纹谱`, { exact: false })
    .first()
    .waitFor();
}

async function run() {
  const page = await open(1360, 900);
  const click = (name) => button(page, name).click();
  report.step = "精选图识纹与解纹";
  const id = await generate(page);
  const current = () =>
    page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)),
      `wenaissance:v0.1:design:${id}`,
    );
  const draft = await current();
  assert.equal(draft.source.analysis.source.id, "met:69767");
  assert(
    draft.source.analysis.warnings.some((w) => w.includes("使用缓存结果")),
  );
  assert(
    draft.steps.some(
      (s) =>
        s.model === draft.recognition.model.name && s.note.includes("命中缓存"),
    ),
  );
  const layer = (w) => w.layers.find((l) => l.id === "motifs");
  assert(!layer(draft.wenpus.main).centered);
  await page.getByRole("tab", { name: "AI 对话" }).click();
  report.step = "连续失败后回滚";
  await propose(
    page,
    "把 motifs 图层改成 pg 并开启带心，这两项都不能改。每轮都严格输出以下两个操作，无论检查器提示什么都要保留 pg 和 true。" +
      conflict,
    "rollback",
  );
  assert(same(await current(), draft), "回滚后原稿已改变");
  assert.equal(await button(page, "采用").count(), 0);
  report.step = "放弃候选";
  await propose(
    page,
    "请把 motifs 图层改为 p2。只输出一个 set_group 操作，按这个格式填写图层名和群名：" +
      '{"ops":[{"op":"set_group","layer":"图层名","group":"群名"}]}',
    "discard",
  );
  await click("放弃");
  await page.locator(".wb-reply").filter({ hasText: "已放弃" }).waitFor();
  assert(same(await current(), draft), "放弃后原稿已改变");
  report.step = "检查器诊断与重试";
  await propose(
    page,
    "请直接输出两个操作，ops 不得为空。第一次请用 " +
      conflict +
      "。仅当检查器报 S001 时把 pg 改为 p1，其余完全保留。",
    "repair",
  );
  await click("对照原稿");
  await click("查看候选");
  assert(same(await current(), draft), "采用前原稿已改变");
  report.step = "采用与溯源";
  await click("采用");
  await page.locator(".wb-reply").filter({ hasText: "已采用" }).waitFor();
  const adopted = await current();
  const w = adopted.wenpus.main;
  assert.equal(layer(w).group, "p1");
  assert.equal(layer(w).centered, true);
  assert.equal(
    w.provenance.ai.length,
    draft.wenpus.main.provenance.ai.length + 1,
  );
  const ai = w.provenance.ai.at(-1);
  assert.equal(ai.model, model);
  const step = adopted.steps.at(-1);
  assert.equal(step.model, model);
  assert(
    step.actor === "ai" &&
      step.action.startsWith("对话改纹谱") &&
      step.note.includes(ai.at),
  );
  assert.equal(adopted.steps.length, draft.steps.length + 1);
  await page.reload();
  await button(page, "去着纹").waitFor();
  assert(same(await current(), adopted), "刷新后纹谱丢失");
  assert(!JSON.stringify(adopted).includes(code), "访问码进入设计");
  report.step = "着纹与成册";
  await click("去着纹");
  await page.waitForURL((url) => url.pathname === `/garment/${id}`);
  await click("生成设计卡");
  await page.waitForURL((url) => url.pathname === `/card/${id}`);
  await button(page, "下载设计卡 PNG").waitFor();
  await page.reload();
  await verifyCard(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click("下载设计卡 PNG"),
  ]);
  const output = join(dir, "card.png");
  await download.saveAs(output);
  const png = await readFile(output);
  assert(png.includes("AI 辅助设计") && !png.includes(code));
  report.step = "跨会话只读分享";
  assert.equal(shares, 0);
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/designs",
    ),
    click("保存并生成只读链接"),
  ]);
  assert.equal(res.status(), 200);
  const record = await res.json();
  const url = await verifyShareQr(page, base, record);
  report.qrMatches = true;
  const viewer = await open(390, 844);
  const [saved] = await Promise.all([
    viewer.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === `/api/designs/${record.id}`,
    ),
    openShare(viewer, url),
  ]);
  assert.equal(saved.status(), 200);
  const shared = await saved.json();
  assert(shared.id === record.id, "读取的设计与刚保存的快照不符");
  assert(!JSON.stringify(shared).includes(code));
  assert(!JSON.stringify(shared).includes("/files/"));
  assert(shared.steps.some((s) => same(s, step)));
  const origin = shared.wenpus.original;
  assert(same(layer(origin), layer(w)));
  assert(same(origin.provenance.ai.at(-1), ai));
  await verifyCard(viewer);
  await viewer.locator(".dc-hero canvas").waitFor();
  assert.equal(await viewer.evaluate(() => localStorage.length), 0);
  assert.equal(await button(viewer, "保存并生成只读链接").count(), 0);
  assert.equal(shares, 1);
  assert.equal(responses.length, report.rounds.length);
  assert.deepEqual(problems, []);
  report.passed = true;
}

// 四个请求用独立设计。预期操作只在浏览器端核对，不发送给模型。
async function runNatural() {
  const cases = [
    ["请把母题层改成二重旋转对称，其余不变。", "set_group", "group", "p2"],
    ["把 motifs 图层的对称群改成 p2。", "set_group", "group", "p2"],
    [
      "让 motifs 图层开启带心，其余保持原样。",
      "set_centered",
      "centered",
      true,
    ],
    [
      "请把 motifs 图层的不透明度调成 60%，其他都保持原样。",
      "set_layer",
      "opacity",
      0.6,
    ],
  ];
  for (const [instruction, op, field, value] of cases) {
    const page = await open(1360, 900);
    try {
      report.step = instruction;
      const id = await generate(page);
      const current = () =>
        page.evaluate(
          (key) => JSON.parse(localStorage.getItem(key)),
          `wenaissance:v0.1:design:${id}`,
        );
      const initial = await current();
      await page.getByRole("tab", { name: "AI 对话" }).click();
      const { attempts, rounds } = await submit(page, instruction);
      let matches = false;
      for (const [i, res] of attempts.entries()) {
        const { raw } = await verifyResponse(res, instruction);
        let ops;
        try {
          ops = JSON.parse(raw)?.ops;
        } catch {
          // 不保存原始模型文本。格式错误单独记为未命中。
        }
        matches = same(ops, [{ op, layer: "motifs", [field]: value }]);
        report.rounds.push({
          scenario: "natural",
          instruction,
          round: i + 1,
          matches,
        });
        if (matches)
          assert(
            same(
              JSON.parse(
                await rounds.nth(i).locator(".wb-json pre").textContent(),
              ),
              ops,
            ),
          );
      }
      assert(same(await current(), initial), "采用前原稿已改变");
      if (!matches || !(await button(page, "采用").isVisible())) continue;
      await button(page, "采用").click();
      await page.locator(".wb-reply").filter({ hasText: "已采用" }).waitFor();
      const adopted = await current();
      const w = adopted.wenpus.main;
      assert.equal(w.layers.find((l) => l.id === "motifs")[field], value);
      assert.equal(w.provenance.ai.at(-1).model, model);
      assert.equal(adopted.steps.at(-1).model, model);
      assert.equal(adopted.steps.length, initial.steps.length + 1);
      await page.reload();
      await button(page, "去着纹").waitFor();
      assert(same(await current(), adopted));
      report.adopted.push(instruction);
    } finally {
      await page.close();
    }
  }
  assert.equal(shares, 0);
  assert.deepEqual(problems, []);
  assert.equal(report.rounds.length, responses.length);
  report.step = "自然指令采用与刷新";
  assert.equal(report.adopted.length, cases.length, "未能精确执行所有自然指令");
  report.passed = true;
}

try {
  if (natural) await runNatural();
  else await run();
} finally {
  await browser.close();
  console.log(report);
  await writeFile(
    join(dir, "result.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
}
