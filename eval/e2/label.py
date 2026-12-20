"""E2 晶格人工标注工具：生成与解纹完全相同的工作图和一个本地标注网页。

用法（仓库根目录）：
    uv run --project services/vision python eval/e2/label.py --set e2
    uv run --project services/vision python eval/e2/label.py --set f2 --labels eval/e2/labels/f2-张三.jsonl

用浏览器直接打开输出的 `var/eval/e2/label/<样本集>/index.html`，不需要启动服务。
工作图用解纹服务的 `decode` 和 `to_work` 按同一框选生成，标注坐标就是解纹返回的工作图像素。
网页不显示算法结果，避免标注人受候选影响。

标注规则（网页里也有）：
- 标最小平移周期，即原胞。点原点 O，再点沿第一个方向第 n 个等价点 A、沿第二个方向第 m 个等价点 B，
  n、m 填在“跨几个周期”里。跨多个周期点能减小误差。
- 有心排列（错行、品字形）的原胞是斜的，第二个点要点在错开的那个等价点上，不要点正上方的。
- 以纹样形状为准。配色在重复之间轮换、导致配色周期更大时，勾选“配色周期更大”并在备注里写明。
- 图里没有二维重复选“没有二维晶格”，看不清或拿不准选“拿不准”。两类都要复核，整批只能预演。

导出的文件放到 `eval/e2/labels/<样本集>-<标注人>.jsonl`，再用 `eval/e2/score.py` 评测。
"""

import argparse
import html
import json
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "services" / "vision"))

from app.vision.imageio import decode, full_roi, to_work  # noqa: E402
from eval.e2 import testset  # noqa: E402

OUT = ROOT / "var" / "eval" / "e2" / "label"


def work_image(data: bytes, roi: dict | None):
    """与 `/api/analyze` 相同的工作图。"""
    img = decode(data)
    work, _ = to_work(img, roi or full_roi(img))
    return work


def build(name: str, out: Path, labels: list[dict]) -> tuple[Path, list[str]]:
    """生成工作图和网页。返回 (网页路径, 未能加载的样本及原因)。"""
    folder = out / name
    (folder / "work").mkdir(parents=True, exist_ok=True)
    items, problems = [], []
    for sample in testset.load_samples(name):
        try:
            data = testset.read_sample(sample)
        except (OSError, ValueError) as exc:
            problems.append(f"{sample['id']}：{exc}")
            continue
        work = work_image(data, sample["roi"])
        file = f"work/{sample['id'].replace(':', '-')}.png"
        (folder / file).write_bytes(cv2.imencode(".png", work)[1].tobytes())
        items.append(
            {
                "id": sample["id"],
                "title": sample["title"],
                "url": sample["source"].get("url", ""),
                "img": file,
                "work": [int(work.shape[1]), int(work.shape[0])],
            }
        )
    page = folder / "index.html"
    page.write_text(render(name, items, labels), "utf-8", newline="\n")
    return page, problems


def render(name: str, items: list[dict], labels: list[dict]) -> str:
    data = json.dumps(
        {"set": name, "items": items, "labels": labels}, ensure_ascii=False
    )
    data = data.replace("</", "<\\/")
    return PAGE.replace("__TITLE__", html.escape(f"E2 晶格标注 · {name}")).replace(
        "__DATA__", data
    )


PAGE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>__TITLE__</title>
<style>
body { margin: 0; font: 14px/1.5 system-ui, sans-serif; display: flex; height: 100vh; }
#side { width: 260px; overflow: auto; border-right: 1px solid #ccc; padding: 8px; box-sizing: border-box; }
#side button { display: block; width: 100%; text-align: left; margin: 1px 0; border: 0; background: none; padding: 2px 4px; cursor: pointer; }
#side button.cur { background: #def; }
#main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
#bar { padding: 6px 8px; border-bottom: 1px solid #ccc; display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
#wrap { flex: 1; overflow: auto; background: #333; }
canvas { display: block; cursor: crosshair; }
#help { font-size: 12px; color: #444; }
.ok { color: #080; } .none { color: #a60; } .unsure { color: #c00; }
input[type=number] { width: 3.5em; }
</style>
</head>
<body>
<div id="side">
  <p>标注人 <input id="who" size="10"></p>
  <p id="author"></p>
  <p><button id="export">导出 JSONL</button><label>导入 <input id="import" type="file" accept=".jsonl"></label></p>
  <div id="list"></div>
</div>
<div id="main">
  <div id="bar">
    <b id="name"></b>
    <a id="link" target="_blank" rel="noreferrer">馆藏页</a>
    <span>状态
      <label><input type="radio" name="st" value="ok">已标注</label>
      <label><input type="radio" name="st" value="none">没有二维晶格</label>
      <label><input type="radio" name="st" value="unsure">拿不准</label></span>
    <span>A 跨 <input id="na" type="number" min="1" value="1"> 个周期，B 跨 <input id="nb" type="number" min="1" value="1"> 个周期</span>
    <label><input id="color" type="checkbox">配色周期更大</label>
    <span>缩放 <select id="zoom"><option value="fit">适应</option><option>1</option><option>2</option><option>3</option></select></span>
    <label><input id="grid" type="checkbox" checked>显示晶格</label>
    <button id="clear">清除点</button>
    <button id="prev">上一张</button><button id="next">下一张</button>
    <span>备注 <input id="note" size="30"></span>
    <span id="info"></span>
    <div id="help">先填写标注人，再依次点原点 O、第一方向第 n 个等价点 A、第二方向第 m 个等价点 B。可拖动修改。标最小平移周期（原胞），错行排列要点错开的等价点。以形状为准，配色轮换另行勾选。每次改动自动保存在本机浏览器，完成后导出。操作说明由 AI 生成。</div>
  </div>
  <div id="wrap"><canvas id="cv"></canvas></div>
</div>
<script>
const DATA = __DATA__;
const KEY = "e2-label-" + DATA.set;
const store = JSON.parse(localStorage.getItem(KEY) || "{}");
for (const rec of DATA.labels) if (!store[rec.id]) store[rec.id] = rec;
const $ = (id) => document.getElementById(id);
$("who").value = localStorage.getItem("e2-label-who") || "";
let idx = 0, img = new Image(), pts = [], drag = -1, scale = 1;

function cur() { return DATA.items[idx]; }
function rec() { return store[cur().id] || {}; }
function save() {
  const it = cur(), st = document.querySelector("input[name=st]:checked"), old = rec();
  const who = $("who").value.trim();
  if (!who) { alert("请先填写标注人，这次修改未保存"); open(idx); $("who").focus(); return; }
  const r = { id: it.id, set: DATA.set, status: st ? st.value : "unsure", work: it.work,
    annotator: who, labeled_at: new Date().toISOString(),
    note: $("note").value.trim(), color_varies: $("color").checked, tool: "eval/e2/label.py" };
  if (pts.length === 3) {
    const na = Math.max(1, +$("na").value || 1), nb = Math.max(1, +$("nb").value || 1);
    r.origin = pts[0];
    r.a = [(pts[1][0] - pts[0][0]) / na, (pts[1][1] - pts[0][1]) / na];
    r.b = [(pts[2][0] - pts[0][0]) / nb, (pts[2][1] - pts[0][1]) / nb];
    r.span = [na, nb]; r.points = pts.map((p) => p.slice());
  }
  if (r.status === "ok" && !r.a) r.status = "unsure";
  // 单纯查看或把点拖回原处时，不改变署名和时间。
  const unchanged = ["status", "note", "color_varies", "points", "span"].every(
    (k) => JSON.stringify(r[k]) === JSON.stringify(old[k])
  );
  if (unchanged) return;
  const prev = old.annotator && old.annotator !== who ? old.annotator : old.previous_annotator;
  if (prev) r.previous_annotator = prev;
  store[it.id] = r;
  localStorage.setItem(KEY, JSON.stringify(store));
  list(); draw();
}
function list() {
  const r = rec();
  $("author").textContent = (r.annotator ? "本图由 " + r.annotator + " 标注" : "本图尚未署名")
    + (r.previous_annotator ? "，上次由 " + r.previous_annotator + " 标注" : "");
  $("list").innerHTML = "";
  DATA.items.forEach((it, i) => {
    const b = document.createElement("button"), r = store[it.id];
    b.textContent = (i + 1) + ". " + it.id + (r ? { ok: " ✓", none: " ∅", unsure: " ?" }[r.status] : "");
    if (r) b.className = r.status;
    if (i === idx) b.classList.add("cur");
    b.onclick = () => open(i);
    $("list").appendChild(b);
  });
}
function open(i) {
  drag = -1;
  idx = (i + DATA.items.length) % DATA.items.length;
  const it = cur(), r = rec();
  $("name").textContent = (idx + 1) + "/" + DATA.items.length + " " + it.id + " " + it.title;
  $("link").href = it.url;
  pts = r.points ? r.points.map((p) => p.slice()) : [];
  $("na").value = r.span ? r.span[0] : 1; $("nb").value = r.span ? r.span[1] : 1;
  $("note").value = r.note || ""; $("color").checked = !!r.color_varies;
  document.querySelectorAll("input[name=st]").forEach((x) => (x.checked = x.value === r.status));
  img = new Image(); img.onload = draw; img.src = it.img;
  list();
}
function draw() {
  const cv = $("cv"), it = cur(), z = $("zoom").value, wrap = $("wrap");
  scale = z === "fit" ? Math.min((wrap.clientWidth - 4) / it.work[0], (wrap.clientHeight - 4) / it.work[1]) : +z;
  cv.width = Math.round(it.work[0] * scale); cv.height = Math.round(it.work[1] * scale);
  const g = cv.getContext("2d");
  g.drawImage(img, 0, 0, cv.width, cv.height);
  g.save(); g.scale(scale, scale);
  if (pts.length === 3 && $("grid").checked) {
    const na = Math.max(1, +$("na").value || 1), nb = Math.max(1, +$("nb").value || 1);
    const a = [(pts[1][0] - pts[0][0]) / na, (pts[1][1] - pts[0][1]) / na];
    const b = [(pts[2][0] - pts[0][0]) / nb, (pts[2][1] - pts[0][1]) / nb];
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    if (la > 2 && lb > 2) {
      const n = Math.ceil(Math.hypot(...it.work) / Math.min(la, lb)) + 2;
      g.strokeStyle = "rgba(255,40,40,0.8)"; g.lineWidth = 1.5 / scale; g.beginPath();
      for (let k = -n; k <= n; k++) {
        for (const [u, v] of [[a, b], [b, a]]) {
          g.moveTo(pts[0][0] + k * u[0] - n * v[0], pts[0][1] + k * u[1] - n * v[1]);
          g.lineTo(pts[0][0] + k * u[0] + n * v[0], pts[0][1] + k * u[1] + n * v[1]);
        }
      }
      g.stroke();
      const ang = Math.abs((Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI);
      $("info").textContent = `|a|=${la.toFixed(1)} |b|=${lb.toFixed(1)} 夹角 ${ang.toFixed(1)}° 工作图 ${it.work[0]}×${it.work[1]}`;
    }
  } else $("info").textContent = `已点 ${pts.length}/3 个点，工作图 ${it.work[0]}×${it.work[1]}`;
  ["O", "A", "B"].forEach((t, i) => {
    if (!pts[i]) return;
    g.fillStyle = ["#ff0", "#0ff", "#f0f"][i];
    g.beginPath(); g.arc(pts[i][0], pts[i][1], 5 / scale, 0, 7); g.fill();
    g.font = `${14 / scale}px sans-serif`; g.fillText(t, pts[i][0] + 7 / scale, pts[i][1] - 7 / scale);
  });
  g.restore();
}
function pos(e) { const r = $("cv").getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; }
$("cv").onmousedown = (e) => {
  const p = pos(e);
  drag = pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 8 / scale);
  if (drag < 0 && pts.length < 3) {
    pts.push(p);
    if (pts.length === 3) document.querySelector("input[name=st][value=ok]").checked = true;
    save();
  }
};
$("cv").onmousemove = (e) => { if (drag >= 0) { pts[drag] = pos(e); draw(); } };
window.onmouseup = () => {
  if (drag < 0) return;
  drag = -1;
  if (JSON.stringify(pts) !== JSON.stringify(rec().points)) save();
};
for (const id of ["na", "nb", "note", "color"]) $(id).onchange = save;
$("who").onchange = () => localStorage.setItem("e2-label-who", $("who").value.trim());
document.querySelectorAll("input[name=st]").forEach((x) => (x.onchange = save));
$("zoom").onchange = draw; $("grid").onchange = draw; window.onresize = draw;
$("clear").onclick = () => { pts = []; save(); };
$("prev").onclick = () => open(idx - 1); $("next").onclick = () => open(idx + 1);
$("export").onclick = () => {
  const who = $("who").value.trim();
  if (!who) { alert("先填标注人"); return; }
  const records = DATA.items.map((it) => store[it.id]).filter(Boolean);
  if (!records.length) { alert("还没有可导出的标注"); return; }
  const unsigned = records.filter((r) => !r.annotator?.trim());
  if (unsigned.length && !confirm(`有 ${unsigned.length} 条未署名记录，将保留空署名供复核。继续导出？`)) return;
  const names = [...new Set(records.map((r) => r.annotator).filter(Boolean))];
  if (names.length > 1 && !confirm(`文件将保留 ${names.join("、")} 各自的署名。继续导出？`)) return;
  const lines = records.map((r) => JSON.stringify(r));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\\n") + "\\n"], { type: "application/jsonl" }));
  a.download = `${DATA.set}-${who}.jsonl`; a.click();
};
$("import").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  const text = await file.text();
  const incoming = new Map();
  try {
    for (const line of text.split("\\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (!DATA.items.some((it) => it.id === r.id) || (r.set && r.set !== DATA.set)) {
        throw new Error("标注与本批图片不匹配");
      }
      if (incoming.has(r.id)) throw new Error("文件含重复编号 " + r.id);
      incoming.set(r.id, r);
    }
  } catch (err) { alert("未导入文件。" + err.message); return; }
  const conflicts = [...incoming.keys()].filter((id) => store[id]);
  if (conflicts.length && !confirm(`导入将替换 ${conflicts.length} 条已有标注及署名。是否继续？`)) return;
  for (const [id, r] of incoming) store[id] = r;
  localStorage.setItem(KEY, JSON.stringify(store));
  open(idx);
};
open(0);
</script>
</body>
</html>
"""


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--set", choices=("e2", "f2"), required=True, help="样本集")
    parser.add_argument(
        "--labels", type=Path, help="预先载入的标注文件，用于续标或复核"
    )
    args = parser.parse_args(argv)
    labels = testset.read_jsonl(args.labels) if args.labels else []
    page, problems = build(args.set, OUT, labels)
    for problem in problems:
        print(problem)
    print(f"用浏览器打开 {page}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
