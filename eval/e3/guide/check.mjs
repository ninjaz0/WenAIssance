import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const folder = process.argv[2];
const dom = new JSDOM(readFileSync(join(folder, "index.html"), "utf8"), {
  url: "https://test.invalid/",
  runScripts: "outside-only",
});
const w = dom.window;
const el = (id) => w.document.getElementById(id);
const choose = (id, value) =>
  el(id).querySelector(`[value="${value}"]`).click();
w.matchMedia = () => ({ matches: false });
w.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
w.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
let blob;
w.Blob = Blob;
w.URL.createObjectURL = (value) => {
  blob = value;
  return "blob:test";
};
let downloadedName;
w.HTMLAnchorElement.prototype.click = function () {
  downloadedName = this.download;
};
w.confirm = () => true;
let fileText = "",
  failDisk = false;
w.showSaveFilePicker = async () => ({
  name: "test.json",
  getFile: async () => ({ size: fileText.length }),
  createWritable: async () => {
    let buffer;
    return {
      write: async (text) => {
        if (failDisk) throw new Error("disk full");
        buffer = text;
      },
      close: async () => {
        fileText = buffer;
      },
      abort: async () => {},
    };
  },
});
const settled = async () => {
  for (let i = 0; i < 50 && el("persist").textContent.includes("正在"); i++)
    await new Promise((resolve) => setTimeout(resolve, 2));
  assert(!el("persist").textContent.includes("正在"));
};
Object.defineProperties(el("photo"), {
  naturalWidth: { value: 400 },
  naturalHeight: { value: 200 },
});
el("paper").getBoundingClientRect = () => ({
  left: 10,
  top: 20,
  width: 200,
  height: 100,
});
const tap = (x, y) => {
  const event = {
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: 10 + x / 2,
    clientY: 20 + y / 2,
  };
  el("paper").onpointerdown(event);
  el("paper").onpointerup(event);
};
const name = (who) => {
  el("author").value = who;
  el("start").click();
};
const ready = () => el("photo").onload();
const save = () => el("save").click();
const write = async (file) => {
  el("export").click();
  writeFileSync(join(folder, file), await blob.text());
};
async function check() {
  w.eval(w.document.scripts[1].textContent);
  ready();
  save();
  assert.match(el("message").textContent, /类别/);
  choose("classes", "test");
  tap(200, 100);
  el("useTitle").click();
  save();
  assert(el("account").open);
  name("测试甲");
  assert.equal(el("jump").value, "1");
  assert.equal(el("count").textContent, "已完成 1 / 2");
  ready();
  choose("decision", "unsure");
  save();
  assert.match(el("message").textContent, /理由/);
  await write("e3.csv");
  const supplement = process.argv[3] === "--supplement";
  const stem = supplement ? "supplement-e3-测试甲" : "e3-测试甲";
  assert.equal(downloadedName, `${stem}.csv`);
  el("files").click();
  el("download").click();
  assert.equal(downloadedName, `${stem}-backup.json`);
  const backup = blob;
  el("profile").click();
  name("测试乙");
  assert.equal(el("count").textContent, "已完成 0 / 2");
  assert.equal(el("evidence").value, "");
  Object.defineProperty(el("upload"), "files", { value: [backup] });
  let denied = false;
  w.alert = () => {
    denied = true;
  };
  await el("upload").onchange();
  assert(denied);
  el("profile").click();
  name("测试甲");
  assert.equal(el("jump").value, "1");
  assert.equal(el("count").textContent, "已完成 1 / 2");
  el("prev").click();
  ready();
  el("allOver").click();
  assert.equal(el("count").textContent, "已完成 0 / 2");
  await el("upload").onchange();
  assert.equal(el("count").textContent, "已完成 1 / 2");
  if (supplement) {
    assert.match(el("setTitle").textContent, /补采/);
    assert(el("batch").hidden);
    ready();
    choose("decision", "unsure");
    el("evidence").value = "无法确认主纹";
    el("evidence").oninput();
    save();
    assert(el("finished").open);
    assert.match(el("finishText").textContent, /补采 CSV/);
    assert.doesNotMatch(el("finishText").textContent, /150|备用图/);
    return;
  }
  choose("sets", "e2");
  ready();
  tap(100, 50);
  tap(300, 50);
  save();
  assert.match(el("message").textContent, /还需要点/);
  tap(200, 50);
  save();
  assert.match(el("message").textContent, /直线/);
  el("undo").click();
  tap(100, 150);
  el("na").value = "2";
  el("na").oninput();
  assert.equal(el("overlay").querySelectorAll("path").length, 2);
  save();
  ready();
  assert.equal(el("jump").value, "1");
  await write("e2.jsonl");
  choose("status", "none");
  save();
  assert(el("finished").open);
  el("finished").close();
  choose("sets", "f2");
  ready();
  assert.equal(el("count").textContent, "已完成 0 / 2");
  el("skip").click();
  assert.equal(el("jump").value, "1");
  el("pending").click();
  assert.equal(el("jump").value, "0");
  // 容量耗尽且没有 IndexedDB 时，主动选择新文件；每次提交都要等到文件写入结束。
  w.Storage.prototype.setItem = () => {
    throw new w.DOMException("full", "QuotaExceededError");
  };
  ready();
  tap(100, 50);
  assert.match(el("problem").textContent, /空间不足/);
  assert(!el("rescueFile").hidden);
  await el("rescueFile").onclick();
  await settled();
  assert.equal(el("alert").hidden, true);
  assert.equal(el("persist").textContent, "已写入 test.json");
  assert.equal(JSON.parse(fileText).records["test:0"].draft.points.length, 1);
  tap(200, 50);
  tap(100, 150);
  save();
  await settled();
  const data = JSON.parse(fileText);
  assert.equal(data.task, "f2");
  assert.equal(data.author, "测试甲");
  assert.equal(data.records["test:0"].saved, true);
  assert.deepEqual(data.records["test:0"].draft.points[1], [200, 50]);
  const previous = fileText;
  ready();
  failDisk = true;
  choose("status", "unsure");
  await settled();
  assert.match(el("problem").textContent, /文件写入失败/);
  assert.equal(fileText, previous);
  assert.equal(el("persist").hidden, true);
  el("rescueBackup").click();
  const downloaded = JSON.parse(await blob.text());
  assert.equal(downloaded.records["test:1"].draft.status, "unsure");
  assert.equal(downloaded.records["test:0"].saved, true);
  denied = false;
  await el("rescueFile").onclick();
  assert(denied);
  assert.equal(fileText, previous);
}
try {
  await check();
} finally {
  w.close();
}
