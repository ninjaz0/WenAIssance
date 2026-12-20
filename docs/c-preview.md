# 着纹、设计卡与本机分享

## 启动与验证

在仓库根目录执行 `pnpm setup` 和 `pnpm dev`，由视觉服务统一提供设计快照、知识库、识纹与解纹接口。开发时让 `VITE_API_BASE` 留空，前端通过同源代理读取配图和访问接口。若只验着纹与成册，可改用[独立预览](../deploy/README.md)。不要让两套服务同时使用同一端口或测试库。

### 五图离线联排

准备匹配当前代码的可信轻量包，按[五图包说明](../eval/e3/demo.md)核对打包者单独提供的 SHA-256，导入为 `exhibit`。已导入同版数据时跳过导入命令。浏览器测试使用已登记的 Playwright 1.62.1，默认需要本机 Edge，也可通过 `E2E_BROWSER` 指定已安装的 Chrome 通道 `chrome`。首次联网安装测试工具和项目依赖后，先构建生产版，再运行联排。

```console
pnpm setup
npm install --prefix var/browser --no-save --package-lock=false --ignore-scripts playwright@1.62.1
uv run --project services/vision python eval/e3/bundle.py import var/demo/vision-offline.zip --name exhibit
pnpm --filter @wenaissance/web exec vite build
pnpm e2e --offline exhibit
```

脚本自动启动回环服务，使用随机测试码和临时设计库，不需另开 `pnpm dev`。先跑分段和着纹示例检查，再用五张精选图各走两轮识纹、解纹、创纹、着纹和成册。每次新建设计，核对同一编号、换色与刷新、单次填码、着纹保存后回到试样页刷新、设计卡 PNG 和独立窄屏会话只读回显。脚本核对纹谱来源、开合度和整份本地记录，从页面已加载的二维码像素解码，逐字核对服务端编号、返回路径和页面链接，再在独立会话中打开解码得到的地址。每次记录与 PNG 保存在 `var/flow-*/`。识纹复用离线缓存，创纹使用手动换色。不要将结果当作模型实推、手机扫码或公网联测的证据。

12 月 20 日的[集成复测](../eval/RESULTS.md)已连续通过十次。着纹示例逐字段比对保存与回读数据，平面预览须一致。马面裙的 3D 预览另按像素检查，尺寸、透明度须相同，最多万分之一的像素允许色值相差 1 级。

### 真实模型对话联排

先完成上面的生产构建、Playwright 安装和五图包导入，再准备[已登记的本机推理服务与权重](compliance.md)。默认在 PATH 中寻找 `llama-server`，模型文件为 `var/models/qwen3-vl-2b/Qwen3VL-2B-Instruct-Q4_K_M.gguf`。路径不同时追加 `--server` 和 `--model` 参数。脚本会验证模型摘要。

```text
uv run --offline --project services/vision python scripts/e2e-chat.py exhibit
```

脚本只启动回环服务，使用临时数据库、随机测试口令和精选图缓存，不加载项目的模型密钥。识纹和解纹使用缓存，对话由本机模型逐轮生成。依次检查四轮失败回滚、合法候选放弃、检查器返回 S001 后修复并采用。冲突场景的输入中提供首轮操作示例，以保证能复现检查器反馈。放弃分支指定图层和目标对称群，并给出带占位符的操作格式。测试逐轮比对网页原文、模型请求和实际响应，空操作、缺少反馈或未改变纹谱都不能通过。结果只说明受控场景下的联排情况，不能作为开放指令成功率。

采用后检查刷新、AI 来源、着纹、成册、PNG 标识和二维码只读分享。每次记录保存在 `var/chat-*/result.json`，导出文件为同目录的 `card.png`。只读地址、测试口令和上传内容不写入报告。五图流程的 `runs.jsonl` 另用 `garmentReload` 和 `qrMatches` 记录着纹刷新及二维码比对结果。

### 手动复验

1. 打开终端所示地址，进入「着纹」。选马面裙并切到侧面，开合度从 0 拉到 100。闭合时面纹连续，展开后露出里纹。可拖动旋转、滚轮缩放、全屏预览，或演示开合与摆动。没有 WebGL 2 的设备将自动切换为平面排布。
2. 切换配色和分区指派，在右栏展开位置设置，调整旋转或偏移，再点撤销。点「一键配套」恢复配方。增加褶数，确认推算腰围和展开用幅更新。缩小幅宽触发 G003，此时应禁止生成卡片和导出。选「错行回纹与团花」触发 S005，点「按建议调整带高」后恢复。
3. 重置参数后生成设计卡，核对颜色、开合度和尺寸。下载 1920 × 1350 设计卡 PNG，确认 AI 标识。先核对[分享范围](compliance.md)，再点「保存并生成只读链接」。服务在 `var/designs.sqlite3` 新建随机编号快照，获得链接的人可以读取整份快照。回环地址仅限本机，`/card/demo` 与 `/s/demo` 是固定示例。
4. 在 2D 排布中核对折线和印花区，下载 PNG 和 SVG。标识位于说明栏和 PNG iTXt 或 SVG metadata 中。PNG 为 2 像素/毫米，SVG 保留矢量路径，位图以 PNG 原色内嵌，说明栏另占 48 毫米。均为数字试样，未经实物打样或标识标准符合性审查。
5. 选方巾，检查 3D 波面及平面中心、底纹、边饰、角隅。设计卡展示方巾正投影排布。
6. 用一份新设计，从工作台分别经工具栏和顶部导航进入着纹，确认设计编号和副纹槽位不变。「生成设计卡」会保存当前试样并进入同编号卡片。回工作台给同一槽位改色后，结果页和旧卡应提示重新着纹。重新配套后检查里纹、原稿与 AI 标识，旧分享链接应保持原样。

| 命令 | 覆盖范围 |
|---|---|
| `pnpm check` | 代码质量、类型、几何、契约与快照往返 |
| `pnpm e2e` | 分段示例和临时数据库的保存、回读、无效输入和知识库检查 |
| `pnpm e2e --browser http://127.0.0.1:5173` | 另测着纹成册。需先启动本机网页和 API，按实际端口修改。会向指定预览库写入四份快照，务必使用测试库与测试访问码 |
| `node scripts/e2e-metadata.mjs 文件.png 文件.svg` | 单独检查导出元数据 |
| `node data/kb/check.mjs` | 校验知识库草稿并统计核验进度 |

离线构建与 Compose 配置见[本机演示](../deploy/README.md)。浏览器测试拦截非本机 HTTP 请求，检查两套服装、全屏和撤销、调整后的分享回显、二维码内容及三种文件下载。

## 纹谱衔接

data/garments/tiles.json 是运行时示例缓存，由 `node data/garments/build-tiles.mjs` 生成，也可以将兼容的 packages/wenpu/src/index.ts 路径作为第一个参数传入。脚本从 generators.json 开始，调用 parse、applyOps、check、diff、renderTile、inlineImages，生成三套各四个槽位的纹谱及花回。不要手改缓存。重新生成后按仓库格式化规则检查。

着纹页和设计卡在需要时动态导入 packages/wenpu/src/index.ts，引擎不进首屏包。导入结果用 satisfies 对照 packages/garment/src/derive.ts 的 PatternEngine，接口不一致时 tsc 报错。

- 可选择另四份示例或导入不超过 128 KiB 的纹谱 JSON。通过引擎 parse、applyOps、check、renderTile、inlineImages 和 diff 生成配套。保留母题、图层、结构及花回长宽比，改变配色。
- 选择「方菱位图」，或在文件选择框中同时选中 contracts/fixtures/wenpu 里的 minimal-raster.json 和 diamond.png。可使用同目录的 PNG 文件名或内嵌 PNG，最多 8 张，合计 768 KiB，每边不超过 2048 像素并与原谱声明一致。不会下载外部图片。仅在主动保存时存入原谱和引用的 PNG。请确认素材可分享。位图本身保持原色，导出 SVG 仍含原始像素，需留意 C004 分辨率警告。
- 检查非正方形花回时选「回纹与团花改稿」，默认应显示 120 × 80 mm。调整旋转和偏移后保存，在新页面打开链接，核对来源、配色和几何形状。
- 带饰图层（frieze）按带高把边长折算到纹谱尺度，经 `ctx.boundEdges` 传给 check。S005 报错时禁止生成设计卡和导出。马面裙可点「按建议调整带高」：建议值不低于 20 mm，也不与下一条带或裙摆重叠，理想带高略超出时取边界值，取整后复查 S005；没有可行值时提示换用其他纹谱。完全透明的底色层不算底色。只有图层实际放置的位图需要附图。方巾边饰尺寸固定，只能换用其他纹谱。
- 分享页按 assign → patterns → wenpus 读取已保存的纹谱和分区参数，只渲染实际引用的纹谱；与内置示例逐字相同的记录按示例回读，不加载引擎。写明的 scale、rotate、offset 须与本页排布一致。preview 只提供配色序号、开合度和本地 PNG，缺省或无效时取默认值。
- 回读时对引用的纹谱运行 check 和带饰检查，有错误时设计卡列出原因并禁用下载。缩放按相对误差比较。本页排布不了的设计说明原因，并列出被引用纹谱的来源与许可和设计步骤。设计卡合并设计级来源与所用纹谱登记的来源。保存了原谱且主纹的 provenance.parent 指向它时按派生展示并列出原谱来源，否则按纹谱原有配色展示。

`outfit`、`design` 和 `kb-entry` 已合入 [contracts](../contracts/)，测试和预览服务直接使用正式契约。着纹与设计卡的回读示例见 [design/demo.json](../contracts/fixtures/design/demo.json)。

## 仍需负责人验收

请复核数据保留与删除、访问控制和限流、知识库引文、真实手机跨网、桌面系统兼容性和实际导出观感。以本次构建的测试记录为准。
