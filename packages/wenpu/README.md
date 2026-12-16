# 纹谱引擎 v0.1

在仓库根目录执行 `pnpm setup` 后，可直接运行以下命令。

```sh
pnpm wenpu render contracts/fixtures/wenpu/generators.json --png --out flower.png
pnpm wenpu render contracts/fixtures/wenpu/minimal-raster.json --region 240x160 --out cloth.svg
pnpm wenpu check contracts/fixtures/wenpu/multi-layer.json --json
pnpm wenpu text contracts/fixtures/wenpu/derived.json
```

## 命令行

- `render <文件> [--png] [--out 路径] [--dpi 数值] [--region 宽x高]` 默认在当前目录导出同名 SVG。可指定文件或已有目录。区域单位为毫米，省略则输出一个花回。PNG 分辨率依次取命令行、纹谱工艺值、300 dpi。
- `check <文件> [--json]` 输出中文诊断或 JSON 数组。有错误时退出码为 1，仅有警告、提示或无诊断时为 0。
- `text <文件>` 输出色卡、母题、图层和溯源摘要。

CLI 在输入 JSON 所在目录解析相对图片路径。SVG 和 PNG 都会内联本地图片，已有 data URI 可直接使用。对服务端的 `/files/` 地址，请在浏览器使用同源服务，或先把图片下载到本地并改用相对地址。

## 连续纹示例

将下面选用的 JSON 保存为对应文件，在仓库根目录运行示例命令。文件放在其他目录时，把命令里的文件名换成实际路径。

### 卍字不到头

`wan-linked.json` 显式指定新建卍字的 `linked` 形制、臂长和笔宽。每个花回为 40 × 40 毫米，`p1` 开带心后，字心分别在 `[0.25, 0.25]` 和 `[0.75, 0.75]`。相邻行错开半格，臂端等宽直连。下面的命令导出 3 × 3 个花回。

```json
{
  "version": "0.1", "id": "wp_wan", "name": "卍字不到头", "unit": "mm", "sources": [],
  "palette": [{ "id": "paper", "hex": "#FFFFFF" }, { "id": "ink", "hex": "#194B52" }],
  "motifs": {
    "m": { "kind": "gen", "gen": "wan", "params": { "style": "linked", "arm": 25, "stroke": 8 }, "fills": ["ink"] }
  },
  "repeat": { "w": 40, "h": 40 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "wallpaper", "id": "main", "group": "p1", "centered": true,
      "items": [{ "motif": "m", "at": [0.25, 0.25], "size": 40 }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

```sh
pnpm wenpu render wan-linked.json --png --region 120x120 --dpi 254 --out final-linked.png
```

- 保留 `"style": "linked"`，将 `arm` 改为 20 可在臂端留出半宽细接笔。加上 `"direction": "right"` 可换成卐。
- 画细框方格时用 `{ "style": "framed" }`，把 `centered` 设为 `false`，`at` 改为 `[0.5, 0.5]`，保持 `size = 40`。
- 旧纹谱省略 `style` 时沿用 `legacy` 回折，无需改稿。若从上例试画旧版四字排法，改用 `{ "style": "legacy", "arm": 20, "stroke": 8 }`、`p4`、`centered = false`、`size = 20`，保留 `at = [0.25, 0.25]`。

### 龟背锦

`tortoise-p6m.json` 的单元宽 20 毫米、高 20√3 毫米。`p6m` 自动错半格，六角框共边。将 `params` 换成 `{}` 可画单线素格。格心处的旋转和镜像副本重合，`check` 会提示 S003，保持 `size` 等于单元宽即可。

```json
{
  "version": "0.1", "id": "wp_tortoise", "name": "龟背锦", "unit": "mm", "sources": [],
  "palette": [{ "id": "paper", "hex": "#183F42" }, { "id": "ink", "hex": "#F1DDAC" }, { "id": "gold", "hex": "#D49950" }],
  "motifs": {
    "m": { "kind": "gen", "gen": "tortoise", "params": { "stroke": 4, "double": true, "ornament": "dot" }, "fills": ["ink", "gold"] }
  },
  "repeat": { "w": 120, "h": 103.92304845413263 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "wallpaper", "id": "main", "group": "p6m", "div": [6, 3],
      "items": [{ "motif": "m", "at": [0.5, 0.5], "size": 20 }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

```sh
pnpm wenpu render tortoise-p6m.json --png --dpi 254
```

### 三瓣双卷

`ruyi-head.json` 用 `ruyi_cloud` 的空参数画一朵云头。下例用 `p1` 开带心，格角和格心交错排布。中瓣高度 `peak` 缺省为 22，肩部笔宽 `stroke` 缺省为 9。只保留 `"fills": ["ink"]` 可改为单色。

```json
{
  "version": "0.1", "id": "wp_ruyi_head", "name": "三瓣双卷", "unit": "mm", "sources": [],
  "palette": [
    { "id": "paper", "hex": "#FAEED3" }, { "id": "ink", "hex": "#154C56" },
    { "id": "accent", "hex": "#D9A248" }
  ],
  "motifs": {
    "cloud": { "kind": "gen", "gen": "ruyi_cloud",
      "params": {}, "fills": ["ink", "accent"] }
  },
  "repeat": { "w": 40, "h": 46 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "wallpaper", "id": "main", "group": "p1", "div": [1, 1], "centered": true,
      "items": [{ "motif": "cloud", "at": [0, 0], "size": 30, "rotate": 0, "mirror": false }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

```sh
pnpm wenpu render ruyi-head.json --png --region 120x138 --dpi 254 --out final-head.png
```

### 四合如意

`ruyi-four.json` 复用三瓣双卷。把一朵左右对称的云头放在左上方，尖端指向左上角，再用 `rosette` 层的 `C4` 绕格心旋转。四朵分别朝向四角，组合图案具有 `D4` 的旋转和镜像对称性。直接用 `D4` 展开会在同一位置重复绘制。

推荐 `size` 取单元宽的 17/40，下面的 40 毫米正方形单元取 17 毫米。在 `peak` 16–28、`stroke` 6–10 范围内调节时，四朵云头之间仍有空隙。旧示例若用 17.5 毫米，将 `peak` 提到 27 或 28 前请先缩至 17 毫米。

```json
{
  "version": "0.1", "id": "wp_ruyi_four", "name": "四合如意", "unit": "mm", "sources": [],
  "palette": [
    { "id": "paper", "hex": "#173F50" }, { "id": "ink", "hex": "#E9BC70" },
    { "id": "accent", "hex": "#AA4334" }
  ],
  "motifs": {
    "cloud": { "kind": "gen", "gen": "ruyi_cloud",
      "params": { "style": "head", "peak": 22, "stroke": 9 }, "fills": ["ink", "accent"] }
  },
  "repeat": { "w": 40, "h": 40 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "rosette", "id": "main", "group": "C4", "div": [1, 1], "centered": false,
      "items": [{ "motif": "cloud", "at": [0.25, 0.25], "size": 17, "rotate": -45, "mirror": false }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

```sh
pnpm wenpu check ruyi-four.json
pnpm wenpu render ruyi-four.json --png --region 120x120 --dpi 254 --out final-four.png
```

### 垂云横襕

`ruyi-band.json` 用带饰层 `frieze / p1` 横向排布下垂云头。推荐花回宽高比 16∶13，关带心。保持 `size` 等于单元宽，左右的接弧和上沿细线就能各自对接。下例导出 5 列 3 行，改为 `--region 160x26` 可单独取一条横襕。

```json
{
  "version": "0.1", "id": "wp_ruyi_band", "name": "垂云横襕", "unit": "mm", "sources": [],
  "palette": [
    { "id": "paper", "hex": "#F5F3E9" }, { "id": "ink", "hex": "#13365C" },
    { "id": "accent", "hex": "#417DA5" }
  ],
  "motifs": {
    "cloud": { "kind": "gen", "gen": "ruyi_cloud",
      "params": { "style": "band" }, "fills": ["ink", "accent"] }
  },
  "repeat": { "w": 32, "h": 26 },
  "layers": [
    { "type": "fill", "id": "ground", "color": "paper" },
    { "type": "frieze", "id": "main", "group": "p1", "div": [1, 1], "centered": false,
      "items": [{ "motif": "cloud", "at": [0.5, 0.5], "size": 32, "rotate": 0, "mirror": false }] }
  ],
  "provenance": { "parent": null, "ops": [], "ai": [], "human": [] }
}
```

```sh
pnpm wenpu render ruyi-band.json --png --region 160x78 --dpi 254 --out final-band.png
```

## 在 Node 中运行公共接口

从仓库根目录运行 `node --input-type=module` 并通过标准输入执行下面整段代码，或将其保存为根目录的 `.mjs` 文件再运行。工作区调用方声明 `@wenaissance/wenpu` 依赖后可直接使用包名。浏览器入口不加载 Node 或 WebAssembly 光栅化模块。

```js
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  parse, check, applyOps, OpError, diff, toText,
  renderTile, renderRegion, inlineImages, symmetry,
} from "./packages/wenpu/src/index.ts";
import { rasterizePng, renderPixels } from "./packages/wenpu/src/node-raster.ts";

const dir = join("contracts", "fixtures", "wenpu");
const read = async name => parse(JSON.parse(await readFile(join(dir, name), "utf8")));
const w = await read("generators.json");
console.log(check(w), toText(w));

try {
  const next = applyOps(w, [
    { op: "set_gen_param", motif: "flower", params: { n: 12 } },
    { op: "set_color", color: "ink", hex: "#284357" },
  ], { actor: "human", note: "增加花瓣并换色" });
  console.log(diff(w, next));
} catch (error) {
  if (error instanceof OpError) console.error(error.index, error.op);
  throw error;
}

const tile = renderTile(w, { layers: ["main"] });
const region = renderRegion(w, { widthMm: 100, heightMm: 60, originMm: [25, -8] });
console.log(tile.widthMm, tile.heightMm, region.length);

const raster = await read("minimal-raster.json");
const svg = renderTile(raster, { resolveHref: href => href }).svg;
const embedded = await inlineImages(svg, async href =>
  new Blob([await readFile(join(dir, href))], { type: "image/png" }));
console.log((await rasterizePng(embedded, 150)).length);
console.log((await renderPixels(tile.svg, 150)).width);

console.log(symmetry.groups.p4m.ops, symmetry.friezeGroups.p11g);
console.log(symmetry.parseRosetteGroup("D6"), symmetry.rosetteOps("D6"));
console.log(symmetry.equivalents("cm", { w: 40, h: 20 }, [3, 5]));
```

## 设计卡溯源摘要

在仓库根目录把下段保存为 `lineage-demo.mjs`，执行 `node lineage-demo.mjs`。示例使用同一组原谱和派生稿，AI 模型名来自示例日志。

```js
import originJson from "./contracts/fixtures/wenpu/generators.json" with { type: "json" };
import currentJson from "./contracts/fixtures/wenpu/derived.json" with { type: "json" };
import { lineage, parse } from "./packages/wenpu/src/index.ts";

const report = lineage(parse(originJson), parse(currentJson));
console.log(report.summaryText);
for (const group of report.changed) console.log(group.category, group.text);
for (const step of report.steps) {
  const by = step.actor === "ai" ? `AI · ${step.model}` : "人工";
  console.log(by, step.action, step.note ?? "");
}
for (const source of report.sources) console.log(source.title, source.license ?? "许可待确认");
```

设计卡正文可用 `summaryText`。`inherited` 的每组包含保留下来的编号，`changed` 的每组可展开 `changes` 查看逐条差异。以换色为例，先找 `category === "palette"` 的组，再按 `change.path.endsWith("/hex")` 取色值明细。连续的同类人工微调会合并，AI 步骤逐条列出。

没有原谱时用 `lineage(null, current)`，仍能读取步骤和署名。来源与许可只覆盖传入的纹谱，设计记录的来源和流程步骤需另行展示。见[溯源规则](../../docs/wenpu-spec.md#61-设计卡溯源摘要)。

## 浏览器光栅化

以下代码可放在已声明工作区依赖的前端模块中。示例用一个 20 毫米的底色花回，结果为 200 × 200 像素。带图片时 `rasterize` 先通过 `fetch` 内联外部图片。

```js
import { parse, renderTile, rasterize } from "@wenaissance/wenpu";

const w = parse({
  version: "0.1", id: "wp_paper", name: "素地", unit: "mm",
  sources: [], palette: [{ id: "paper", hex: "#F7F5ED" }], motifs: {},
  repeat: { w: 20, h: 20 },
  layers: [{ id: "base", type: "fill", color: "paper" }],
  provenance: { parent: null, ops: [], ai: [], human: [] },
});
const bitmap = await rasterize(renderTile(w).svg, 10);
console.log(bitmap.width, bitmap.height);
bitmap.close();
```

## 接入约定

- 群表使用 SVG 顺序的六元矩阵。壁纸和带饰用比例坐标，团花用以单元中心为原点的毫米坐标。`equivalents` 的输入和输出均为毫米，自动补齐带心平移并去重。
- `parse` 复用契约校验。`check` 同步检查业务规则，可传 `{ boundEdges: { band: 250 }, kb: [] }`。S004 在长边 256 像素的网格上估算覆盖率，位图按外框计算。C003 按目标 dpi 估算横纵扫描线上的线宽和间隙，曲线用折线近似，尖角、斜线和亚像素细节需人工复核。
- `applyOps` 只改变操作涉及的内容。派生时由调用方先指定新编号、名称及父谱。AI 步骤必须给出 `model`。省略步骤信息时只追加操作日志，K004 会提示未登记项。
- 生成器支持 `meander`（回纹）、`rosette`（团花）、`wan`（卍字）、`tortoise`（龟背）和 `ruyi_cloud`（如意云头）。[参数范围与连续铺排](../../docs/wenpu-spec.md#22-母题与用色)见规格第 2.2 节。未注册的生成器触发 S002，渲染时跳过。
- Node 子路径 `@wenaissance/wenpu/node` 使用 `@resvg/resvg-wasm` 2.6.2（MPL-2.0）。`rasterizePng` 返回 PNG 字节，`renderPixels` 返回宽高和 RGBA 像素。两者的第三个参数都可以传入与 `inlineImages` 相同的加载函数。

[纹谱规格](../../docs/wenpu-spec.md) · [契约与示例](../../contracts/fixtures/wenpu/)
