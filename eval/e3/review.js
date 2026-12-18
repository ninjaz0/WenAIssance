// 由 samples.py 内嵌到离线页。复核表只保存在当前浏览器和用户导出的文件中。
const $ = (id) => document.getElementById(id);
const cards = Array.from(document.querySelectorAll("article"));
const fields = ["label_id", "region", "evidence", "decision"];
const ids = cards.map((card) => card.dataset.id);
const first = Number($("cards").dataset.first);
const keyPrefix = `e3-review-v1:${$("cards").dataset.batch}:`;
let author, key, rows, index;

function complete(row) {
  return Boolean(
    row?.decision &&
      row.evidence &&
      (row.decision !== "keep" || (row.label_id && row.region)),
  );
}

function progress() {
  const count = ids.filter((id) => complete(rows[id])).length;
  $("count").textContent = `已完成 ${count} / ${cards.length}`;
  $("pending").disabled = count === cards.length;
  $("download").textContent =
    count === cards.length ? "导出复核表" : "导出进度 CSV";
  if (first) {
    const done = ids.slice(0, first).filter((id) => complete(rows[id])).length;
    $("batch-note").hidden = false;
    $("count").textContent =
      `首批 ${done}/${first} · 备用 ${count - done}/${cards.length - first}`;
    if (done === first && count < cards.length)
      $("download").textContent = "首批已完成，导出当前 CSV";
  }
}

function show(i) {
  if (i < 0 || i >= cards.length) return;
  cards[index].hidden = true;
  index = i;
  cards[i].hidden = false;
  $("position").value = String(i);
  $("prev").disabled = i === 0;
  $("next").disabled = i === cards.length - 1;
  for (const name of fields) $(name).value = rows[ids[i]]?.[name] || "";
  progress();
}

function record() {
  const row = {};
  for (const name of fields) row[name] = $(name).value.trim();
  rows[ids[index]] = row;
  try {
    localStorage.setItem(key, JSON.stringify(rows));
    $("saved").textContent = "已存到本机，请定期导出备份。";
  } catch {
    $("saved").textContent = "浏览器不允许本地保存，请在关闭前导出。";
  }
  progress();
}

function nextPending() {
  for (let k = 1; k <= ids.length; k++) {
    const i = (index + k) % ids.length;
    if (!complete(rows[ids[i]])) return show(i);
  }
}

$("start").onsubmit = (event) => {
  event.preventDefault();
  if ($("author").disabled) return;
  author = $("author").value.trim();
  if (!author) return;
  key = keyPrefix + author;
  let draft;
  try {
    draft = localStorage.getItem(key);
  } catch {
    $("saved").textContent = "浏览器不允许本地保存，请在关闭前导出。";
  }
  try {
    rows = JSON.parse(draft || "{}");
    if (!rows || typeof rows !== "object" || Array.isArray(rows))
      throw new Error();
  } catch {
    $("error").textContent = "本机记录无法读取。请先备份，或改用空表。";
    return;
  }
  $("author").disabled = true;
  $("begin").hidden = true;
  $("guide").hidden = true;
  $("editor").hidden = false;
  $("cards").classList.add("reviewing");
  cards.forEach((card, i) => {
    card.hidden = true;
    const group = first ? (i < first ? "首批" : "备用") : "";
    $("position").add(new Option(`${group}${i + 1} · ${ids[i]}`, String(i)));
  });
  index = 0;
  show(
    Math.max(
      0,
      ids.findIndex((id) => !complete(rows[id])),
    ),
  );
};

for (const name of fields) $(name).oninput = record;
$("prev").onclick = () => show(index - 1);
$("next").onclick = () => show(index + 1);
$("pending").onclick = nextPending;
$("position").onchange = () => show(Number($("position").value));

function csv(value) {
  const text = /^[=+@-]/.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

$("download").onclick = () => {
  const lines = ["id,reviewer,label_id,region,evidence,decision"];
  for (const id of ids) {
    const row = rows[id] || {};
    const values = fields.map((name) => row[name] || "");
    lines.push(
      [id, values.some(Boolean) ? author : "", ...values].map(csv).join(","),
    );
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([`${lines.join("\n")}\n`], { type: "text/csv;charset=utf-8" }),
  );
  a.download = `e3-${author.replace(/[^\p{L}\p{N}_-]+/gu, "_")}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
