// 仅由 test_label_page.py 在本地合成样本上运行。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const page = new JSDOM(readFileSync(process.argv[2], "utf8"), {
  url: "http://localhost/",
  runScripts: "outside-only",
});
const w = page.window;
const $ = (id) => w.document.getElementById(id);
const ctx = new Proxy({}, { get: () => () => {} });
w.HTMLCanvasElement.prototype.getContext = () => ctx;
w.Blob = Blob;
let blob;
w.URL.createObjectURL = (value) => {
  blob = value;
  return "blob:local";
};
w.HTMLAnchorElement.prototype.click = () => {};
w.confirm = () => true;
w.alert = () => {};
w.eval(w.document.querySelector("script").textContent);

function switchUser(name) {
  $("who").value = name;
  $("who").onchange();
}
function click(x, y) {
  $("cv").onmousedown({ clientX: x, clientY: y });
  w.onmouseup();
}
async function exported() {
  blob = undefined;
  $("export").onclick();
  return (await blob.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

$("zoom").value = "1";
$("zoom").onchange();
switchUser("乙");
click(25, 35);
$("next").onclick();
click(10, 10);
click(110, 10);
click(10, 60);
switchUser("丙");
const first = await exported();
assert.deepEqual(
  first.map((r) => r.annotator),
  ["甲", "乙"],
);
assert.equal(first[0].labeled_at, "original");
assert.equal(first[1].status, "ok");

$("prev").onclick();
$("cv").onmousedown({ clientX: 25, clientY: 35 });
$("cv").onmousemove({ clientX: 28, clientY: 36 });
w.onmouseup();
$("note").value = "已复核";
$("note").onchange();
const second = await exported();
assert.equal(second[0].annotator, "丙");
assert.equal(second[0].previous_annotator, "甲");
assert.deepEqual(second[1], first[1]);

async function load(rows) {
  const text = async () => rows.map((r) => JSON.stringify(r)).join("\n");
  await $("import").onchange({ target: { files: [{ text }] } });
}

// 导入中途发现错集或重号，或者取消替换，原记录都应完整保留。
const unsigned = { id: "three", set: "f2", status: "none", annotator: "" };
await load([unsigned, { ...unsigned, id: "two", set: "e2" }]);
await load([unsigned, unsigned]);
w.confirm = () => false;
await load([first[0]]);
w.confirm = () => true;
assert.deepEqual(await exported(), second);

// 外部导入未署名记录时，导出人不能代为署名。
await load([unsigned]);
assert.equal((await exported())[2].annotator, "");
page.window.close();
