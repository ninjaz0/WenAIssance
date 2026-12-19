// 对离线页使用合成样本。禁止在正式候选上预填或导出模拟标注。
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const html = readFileSync(process.argv[2], "utf8");
const drafts = new Map();
let blob;
function start(author, allowStorage = true) {
  const w = new JSDOM(html, {
    url: "file:///review.html",
    runScripts: "outside-only",
  }).window;
  if (allowStorage) {
    Object.defineProperty(w, "localStorage", {
      value: {
        getItem: (k) => drafts.get(k),
        setItem: (k, v) => drafts.set(k, v),
      },
    });
  }
  w.Blob = Blob;
  w.URL.createObjectURL = (value) => {
    blob = value;
    return "blob:export";
  };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = () => {};
  w.eval(w.document.querySelector("script").textContent);
  const el = (id) => w.document.getElementById(id);
  el("author").value = author;
  el("begin").click();
  assert.equal(el("editor").hidden, false);
  assert.equal(w.document.querySelectorAll("article:not([hidden])").length, 1);
  return { el, close: () => w.close() };
}
const { el, close } = start("复核甲");
assert.equal(el("label_id").value, "");
function input(name, value) {
  el(name).value = value;
  el(name).oninput();
}
input("decision", "keep");
input("label_id", "type-a");
input("region", "中心");
assert.match(el("count").textContent, /0 \/ 2/);
input("evidence", '题名含"甲",\n图中可见');
assert.match(el("count").textContent, /1 \/ 2/);
el("pending").click();
assert.equal(el("position").value, "1");
input("decision", "unsure");
el("download").click();
writeFileSync(process.argv[3], await blob.text(), "utf8");
close();

const other = start("复核乙");
assert.equal(other.el("decision").value, "");
assert.match(other.el("count").textContent, /0 \/ 2/);
other.close();
const back = start("复核甲");
assert.equal(back.el("position").value, "1");
assert.equal(back.el("decision").value, "unsure");
back.el("prev").click();
assert.equal(back.el("label_id").value, "type-a");
back.close();
const offline = start("复核丙", false);
offline.el("evidence").value = "无法辨认";
offline.el("evidence").oninput();
assert.match(offline.el("saved").textContent, /不允许本地保存/);
offline.close();
