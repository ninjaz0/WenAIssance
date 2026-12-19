# 纹艺复兴 WenAIssance

给服装与纺织品设计学生用的 AI 纹样设计工作台：拍一张纹样照片，产出一套讲得清出处、接得上版、放得上衣服的设计方案。

浙理 AI 校园黑客大赛参赛作品，赛题四（服装设计与时尚创意）。当前为本地集成版，公开演示地址和跨设备验收待确认。

[作品说明](docs/project-description.md) · [演示稿](docs/demo-script.md) · [评测与局限](eval/RESULTS.md) · [合规清单](docs/compliance.md) · [AI 使用日志](docs/ai-usage-log.md)

## 协作规则

- `main` 只能通过合并请求进入，任何人都不能直接推送。
- 每个合并请求至少要有另一个人批准才能合并。
- 仓库不接 CI。合并前由作者在本地跑 `pnpm check`，并把结果写进合并请求。

## 文档

- [项目规划](docs/PLAN.md)
- [基座约定](docs/BASE.md)：目录归属、契约、公共接口、统一命令、协作流程
- 任务书：
  - [A 识纹与解纹](docs/tasks/A-recognize-analyze.md)：`@llzchff`
  - [B 纹谱与创纹](docs/tasks/B-wenpu-create.md)：`@ninjaz0`
  - [C 着纹与成册](docs/tasks/C-garment-card.md)：`@llllllgc`

## 本地开发

使用 Node.js 24 或 26（工具链最低支持 22.22）、pnpm 12.29.0、uv 0.13.7。uv 会按需安装 Python 3.12。还没装 pnpm 的话运行 `npm install -g pnpm@12.29.0`（Node 25 起不再自带 corepack）；uv 的安装方法见 <https://docs.astral.sh/uv/getting-started/installation/>。在仓库根目录依次运行：

1. `pnpm setup` 安装工作区依赖并同步 Python 环境。
2. `pnpm dev` 启动 [本地工作台](http://localhost:5173)，按 Ctrl+C 停止。
3. `pnpm check` 检查格式、lint、类型、契约并运行常规测试。只跑测试用 `pnpm test`。浏览器联排另行运行。

无需模型密钥即可解纹、手动编辑、着纹和制卡。可用有权使用的图片从“解纹”开始，或直接打开[示例工作台](http://localhost:5173/workbench/demo)。示例刷新后复原，要保留改动请点“存为新设计”。普通设计保存在当前浏览器，着纹页点“生成设计卡”才保存试样。点“保存并生成只读链接”才向服务写入分享快照。链接持有人可以读取所分享的纹谱、配图和记录。分享快照不会跟随本机改稿更新，链接目前不会自动过期。

视觉服务默认监听 8000 端口。`VITE_API_BASE` 留空时，Vite 将 `/api` 和 `/files` 同源转发。使用实时识纹或对话时，按 [.env.example](.env.example) 在本地配置服务端，勿提交密钥。`pnpm ping:llm --help` 只展示用法，`pnpm ping:llm` 会实际请求视觉和文本模型，可能计费。

## 五图离线演示

源码不含模型和五图包。首次安装依赖后，将团队提供的可信轻量包放在 `var/demo/vision-offline.zip`，核对打包者单独提供的 SHA-256。首次导入使用空闲目录名，后续可直接启动。包与识纹代码、知识库或馆藏清单不匹配时，按[演示说明](eval/e3/demo.md)重新预热、打包。

```console
uv run --project services/vision python eval/e3/bundle.py import var/demo/vision-offline.zip --name exhibit
node eval/e3/demo.mjs --name exhibit --offline --check
node eval/e3/demo.mjs --name exhibit --offline
```

打开[离线演示](http://127.0.0.1:15173/analyze)，点“试用精选图”，选 Met 69767，保留推荐选区。依次识纹、解纹、点选母题、生成纹谱，编辑后点“去着纹”，再生成设计卡。离线识纹只回放五张图的推荐选区，普通上传仍可解纹。离线模式没有实时文本模型。回环地址生成的只读链接仅供本机使用。

## 自动化检查

- `pnpm e2e` 运行页面分段测试和临时数据库检查。
- `pnpm e2e --offline exhibit` 用已导入的五图包在本机浏览器跑两轮五步联排，另测着纹和成册示例。先安装 Edge 和下列本地测试工具，再以同源配置构建。该命令自启临时服务和测试库，无需另启开发服务器。
- `pnpm e2e --browser http://127.0.0.1:5173` 另测着纹和成册示例。该模式要求有已启动的本地网页和 API，会向对应的预览库写入四份快照。

```console
npm install --prefix var/browser --no-save --package-lock=false --ignore-scripts playwright@1.62.1
pnpm --filter @wenaissance/web exec vite build
pnpm e2e --offline exhibit
```

五图联排覆盖缓存、改色、刷新、着纹、PNG 和独立会话只读回看。记录和导出图保存在本次运行的 `var/flow-*/` 目录。真实模型、手机扫码、公网 HTTPS 和人工标注需另行验收。
