# 着纹、设计卡与本机分享

## 快速启动

macOS 用户可在 Finder 中双击 [quick-start.command](../quick-start.command)，浏览器将自动打开着纹工作台。项目位于 `~/Projects/WenAIssance` 时，启动文件也可以放在桌面等其他位置。保持终端窗口开启，按 Ctrl+C 停止。启动器优先使用本机 `var/quick-start/bin` 中的工具，该目录不会提交到 Git。

安装 Node.js 24、pnpm 和 uv。首次克隆先运行 `pnpm setup`，之后在项目根目录执行：

```text
node deploy/quick-start.mjs
```

脚本每次重新构建前端，启动本机预览服务，默认打开 http://127.0.0.1:8182/garment/demo 。首次运行时 uv 可能需要联网下载依赖。保持终端开启，按 Ctrl+C 停止。端口占用时可运行 `node deploy/quick-start.mjs 8183`，追加 `--no-open` 可关闭自动打开浏览器。设计保存到 `var/designs.sqlite3`。此模式只提供本机着纹、设计卡及分享预览，修改源码后需重新启动。

## 预览操作

在款式栏选择马面裙、百褶裙、方巾或长披肩，更换款式会保留配色和纹样。拖动旋转，使用滚轮或加减按钮缩放。放大后点击「平移」再拖动，或按住 Shift 拖动。双击布面可恢复默认视角。裙装可调整开合及摆动。分区、尺寸和位置在右侧面板，窄屏下移到预览下方。

百褶裙与长披肩采用自建固定尺寸的数字模板。织物光泽与纱线仅用于 3D 展示，印花文件保留平面纹样。设计卡中方巾展示平面排布，其余款式使用默认视角。

## 启动与验证

在仓库根目录操作。先执行 `pnpm setup`。如果 B 的引擎还未合入，先执行 `node scripts/e2e-engine.mjs`，再启动 `pnpm dev`。若尚无 A 的视觉服务，在另一个终端运行 `uv run scripts/e2e-preview.py --serve`。它仅监听 127.0.0.1:8000，前端通过 Vite 代理访问。需要访问码时在启动服务的终端设置 ACCESS_CODE 环境变量，独立测试服务不会读取 .env。视觉服务已挂载两个路由后不要同时启动预览 API。

1. 打开终端所示地址，进入「着纹」。选马面裙并切到侧面，开合度从 0 拉到 100。闭合时面纹连续，展开后露出里纹。可拖动旋转、滚轮缩放、全屏预览，或演示开合与摆动。没有 WebGL 2 的设备将自动切换为平面排布。
2. 切换配色和分区指派，在右栏展开位置设置，调整旋转或偏移，再点撤销。点「一键配套」恢复配方。增加褶数，确认推算腰围和展开用幅更新。缩小幅宽触发 G003，此时应禁止生成卡片和导出。
3. 重置参数后生成设计卡，核对颜色、开合度和尺寸。下载 1920 × 1350 设计卡 PNG，确认 AI 标识。点「保存并生成只读链接」后，可复制链接或查看本地生成的二维码。服务将新建带随机编号的 SQLite 快照，数据库在 var/designs.sqlite3。获得链接的人可以读取整份已提交设计。导入 JSON 的试样还包含完整原谱、引用的 PNG 及其元数据和操作记录。请勿分享未经许可、包含隐私信息或私密来源的记录。生成的链接仅限本机，/card/demo 与 /s/demo 始终是固定示例。
4. 在 2D 排布中核对折线和印花区，下载 PNG 和 SVG。标识位于说明栏和 PNG iTXt 或 SVG metadata 中。PNG 为 2 像素/毫米，SVG 保留矢量路径，位图以 PNG 原色内嵌，说明栏另占 48 毫米。均为数字试样，未经实物打样或标识标准符合性审查。
5. 选方巾，检查 3D 波面及平面中心、底纹、边饰、角隅。设计卡展示方巾正投影排布。

| 命令 | 覆盖范围 |
|---|---|
| `pnpm check` | 代码质量、类型、几何、契约与快照往返 |
| `uv run scripts/e2e-preview.py` | 临时数据库的保存、回读、无效输入和知识库检查 |
| `node scripts/e2e-garment.mjs http://127.0.0.1:5174` | 将端口改为本地前端端口。需 Node 能加载 Playwright 和已安装的 Edge，可用 E2E_BROWSER 指定通道。向预览库写入四份示例，引擎可用时另写一份方菱位图，比较桌面和窄屏分享画布，并检查下载的实际文件 |
| `node scripts/e2e-metadata.mjs 文件.png 文件.svg` | 单独检查导出元数据 |
| `node data/kb/check.mjs` | 校验知识库草稿并统计核验进度 |

离线构建与 Compose 配置见[本机演示](../deploy/README.md)。浏览器测试拦截非本机 HTTP 请求，检查四种款式、全屏和撤销、调整后的分享回显、二维码图像及三种文件下载。

## 纹谱衔接

data/garments/tiles.json 是运行时示例缓存。首次生成使用 B 的 b/wenpu-core 分支 23b4607，未合并该分支。合入后执行 `node data/garments/build-tiles.mjs`，也可以将兼容的 packages/wenpu/src/index.ts 路径作为第一个参数传入。脚本从 generators.json 开始，调用 parse、applyOps、check、diff、renderTile、inlineImages，生成三套各四个槽位的纹谱及花回。不要手改缓存。重新生成后按仓库格式化规则检查。

正式入口是 packages/wenpu/src/index.ts。若本地尚无此入口，运行 `node scripts/e2e-engine.mjs`，脚本从本地 Git 对象 23b4607af3a497e29029bdde1ce0fd68064b934c 读取对应 TypeScript 文件，编译到忽略的 packages/garment/dist/wenpu.mjs。若没有该对象，先获取 B 分支 `git fetch origin b/wenpu-core`。更新后重启 Vite 或重新构建。不会合并分支、改动共享配置或提交编译产物。

- 缺少引擎时，默认试样及 garment-demo-v1 快照仍可用。
- 引擎加载后可选择另四份示例或导入不超过 128 KiB 的纹谱 JSON。通过引擎 parse、applyOps、check、renderTile、inlineImages 和 diff 生成配套。保留母题、图层、结构及花回长宽比，改变配色。
- 选择「方菱位图」，或在文件选择框中同时选中 contracts/fixtures/wenpu 里的 minimal-raster.json 和 diamond.png。可使用同目录的 PNG 文件名或内嵌 PNG，最多 8 张，合计 768 KiB，每边不超过 2048 像素并与原谱声明一致。不会下载外部图片。仅在主动保存时存入原谱和引用的 PNG。请确认素材可分享。位图本身保持原色，导出 SVG 仍含原始像素，需留意 C004 分辨率警告。
- 检查非正方形花回时选「回纹与团花改稿」，默认应显示 120 × 80 mm。调整旋转和偏移后保存，在新页面打开链接，核对来源、配色和几何形状。使用 `node scripts/e2e-garment.mjs http://127.0.0.1:8182 --engine` 强制验证引擎分支。
- garment-palette-v1 分享页从保存的原纹谱重建配方，必须使用兼容的引擎和配方版本。未接通 B 的设计存储前，不能从创纹工作台自动读取编辑中的设计。

## 待接入

- B 评审[契约提案](contract-drafts/README.md)并合入，确认设计存储和公共控件导入路径。请 B 注册根命令 pnpm e2e，待 A、B 上游示例和 API 合入后再联测完整五步。现有浏览器测试仅覆盖着纹、成册。
- A 确认自动挂载 /api 路由、访问码、存储目录和契约验证接口。服务需提供 jsonschema、referencing、ruamel.yaml 和 segno。合入后改用公共校验，移除对草案的依赖。
- 正式发布前完成数据保留和删除策略、访问控制、限流、知识库人工复核、真实手机跨网和 Windows 复测。
