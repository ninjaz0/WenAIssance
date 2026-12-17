# 基座约定

> 版本 v0.1 · 2026-12-14
>
> 12/14 22:00 冻结。冻结后的改法见第 11 节。
>
> 配套文档：总规划 `docs/PLAN.md`，三份任务书在 `docs/tasks/`。

## 0. 这份文档管什么

基座是三个人和三个 AI 会话共用的那部分。它包括仓库、目录归属、契约、公共代码的对外接口、统一命令和协作流程。功能代码不在这里，在各自的任务书里。

三条原则：

1. **功能之间只通过契约交接。** 不直接调用别人功能目录里的代码，不读别人的内部数据结构。
2. **每块公共代码只有一个负责人。** 别人要改就提给他，不让自己的 AI 会话直接改。
3. **任何人任何时候拉下 main 都能跑起来。**

## 1. 已确定的决定

| 事项 | 决定 |
|---|---|
| 仓库 | <https://github.com/ninjaz0/WenAIssance>，私有 |
| 前端 | React + Vite + TypeScript，3D 用 three.js |
| 视觉服务 | Python + FastAPI |
| 包管理 | pnpm workspace；Python 用 uv |
| 协作方式 | 各自分支，只能用合并请求进 main；每个合并请求至少一人批准；改到别人的目录必须由负责人批准 |
| 电脑系统 | Windows 和 macOS 都有，所有脚本必须跨平台 |
| 分工 | 按功能：A 识纹与解纹（`@llzchff`），B 纹谱与创纹（`@ninjaz0`），C 着纹与成册（`@llllllgc`） |
| 契约的权威格式 | JSON Schema，TypeScript 和 Python 都从它校验，不另写一套字段定义 |
| 语言 | 界面和文档用中文；代码里的标识符、文件名用英文 |
| 单位 | 纹谱和着纹方案用毫米；解纹结果用像素 |

## 2. 环境与命令

### 2.1 版本

Node、pnpm、Python、uv 的版本在搭空壳时锁定，写进 `package.json` 的 `engines` 和 `packageManager`，以及 `services/vision/.python-version`。12/14 时仓库所有者的电脑上是 Node 26、pnpm 12、Python 3.12、uv 0.13，以此为起点。

### 2.2 跨平台规则

团队里同时有 Windows 和 macOS，下面几条是硬规定：

- 不写 bash 脚本。脚本一律用 Node（`scripts/*.mjs`）或 Python。
- `package.json` 的命令里不出现 `rm`、`cp`、`export`、行内环境变量赋值这类只在某种 shell 下成立的写法。
- 同时启动多个进程用 Node 脚本，不用 `&`。
- 代码里拼路径用 `path.join` 或 `pathlib`，不手写分隔符。
- 文件名全小写，用连字符，不用中文和空格；不依赖大小写来区分文件。
- 仓库根目录放 `.gitattributes`，文本文件统一用 LF 换行，图片等标为二进制。
- 文本文件统一 UTF-8，不带 BOM。
- Python 一律通过 `uv run` 执行，不要求任何人全局装包。
- 每个里程碑前，`pnpm check` 必须在一台 Windows 和一台 macOS 上各跑通一次。

### 2.3 统一命令

都在仓库根目录执行。

| 命令 | 作用 |
|---|---|
| `pnpm setup` | 装好前端和 Python 两边的依赖 |
| `pnpm dev` | 同时启动前端（5173 端口）和视觉服务（8000 端口） |
| `pnpm check` | 格式、lint、类型检查、TypeScript 测试、Python 测试、契约测试。合并前必须通过 |
| `pnpm test` | 只跑测试 |
| `pnpm wenpu <render\|check\|text> <文件>` | 纹谱命令行 |
| `pnpm e2e` | 演示主流程的端到端检查。先对着示例文件跑，后接真服务 |
| `pnpm ping:llm` | 验证模型接口连通 |
| `pnpm eval:e1`、`pnpm eval:e4` 等 | 跑对应的评测并出结果表。`eval:e1` 跑 `eval/e1/run.py` 的正式基准，参数原样转给它（如 `--local`、`--quick`）；加 `--dev` 改跑 12/16 的开发集 |

### 2.4 环境变量

根目录放 `.env.example`，各人复制成 `.env` 自己填。`.env` 不进仓库。

```
LLM_BASE_URL=          # OpenAI 兼容接口的地址
LLM_API_KEY=
LLM_VISION_MODEL=      # 能看图的模型
LLM_TEXT_MODEL=        # 写纹谱操作的模型
LLM_TIMEOUT=  # 模型接口超时秒数，缺省 60
IMAGE_API_PROVIDER=    # P1 才用
IMAGE_API_KEY=         # P1 才用
ACCESS_CODE=           # 留空则本地不校验
DAILY_BUDGET=          # 每日模型调用次数上限
VITE_API_BASE=         # 留空走同源
```

前端和服务同源：开发时 Vite 把 `/api` 和 `/files` 转给 8000 端口，部署时由 Caddy 转发。只有前端要连别处的服务时才填 `VITE_API_BASE`。

密钥只在服务端使用。前端的模型调用一律走 `/api/llm/chat`。

## 3. 目录与归属

```
WenAIssance/
├─ AGENTS.md                      B   给 AI 会话的规矩
├─ .github/                       B   CODEOWNERS、合并请求模板
├─ scripts/                       B   dev、check 等跨平台脚本；e2e 脚本归 C
├─ contracts/                     B   契约和示例文件（B 把关，起草人见第 4 节）
├─ packages/
│  ├─ wenpu/                      B   纹谱：校验、对称群、展开、渲染、检查、差异、命令行
│  ├─ agent/                      B   Agent 闭环
│  ├─ ui/                         B   设计变量和公共组件
│  └─ garment/                    C   服装模板、褶映射、排布、对花求解
├─ apps/web/src/
│  ├─ app/                        B   外壳、路由自动注册、设计存储
│  └─ features/
│     ├─ analyze/                 A   识纹与解纹页、X 光
│     ├─ workbench/               B   创纹工作台、对话栏
│     ├─ garment/                 C   着纹页、3D
│     ├─ card/                    C   设计卡、分享页
│     └─ about/                   C   关于与合规
├─ services/vision/
│  ├─ app/main.py、app/core/      A   服务骨架：设置、访问码、错误格式、模型代理、存储
│  ├─ app/routers/                    一个功能一个文件，自动加载
│  │  ├─ health、analyze、recognize、restore、llm、image    A
│  │  └─ designs、kb                 C
│  ├─ app/vision/                 A   算法
│  ├─ experiments/                A   12/13 的实验代码
│  └─ tests/                          谁的接口谁写测试
├─ data/
│  ├─ kb/                             知识库条目，各写各的；格式和进度归 C
│  ├─ refs/、colors/              A   参考图清单与下载脚本、传统色名表
│  └─ garments/                   C   服装模板
├─ eval/
│  ├─ e1、e2、e3                  A
│  ├─ e4                          B
│  ├─ e5、e6                      C
│  └─ RESULTS.md                  A   所有对外数字的唯一出处
├─ deploy/                        C   Docker Compose、Caddy 配置
├─ skill/                         B   WorkBuddy Skill（P1）
├─ docs/                          C   规划、任务书、合规清单、AI 使用日志、作品说明
│  ├─ BASE.md、wenpu-spec.md      B
└─ var/                               运行时数据，不进仓库
```

归属写进 `.github/CODEOWNERS`：A 是 `@llzchff`，B 是 `@ninjaz0`，C 是 `@llllllgc`。这个文件随空壳一起建。

## 4. 契约

### 4.1 总则

- 每份契约是 `contracts/<名字>.schema.json`，示例文件放在 `contracts/fixtures/<名字>/`。
- TypeScript 的类型从 schema 生成，运行时也用同一份 schema 校验。Python 直接用同一份 schema 校验。
- 契约测试：所有示例文件在 TypeScript 和 Python 两边都必须通过校验。它是 `pnpm check` 的一部分。
- 每份契约带 `version` 字段，当前是 `"0.1"`。
- 读的一方要忽略不认识的字段，这样加字段不算破坏性改动。
- 先有示例文件，再有实现。接口没做完时，页面先对着示例文件开发。

### 4.2 契约清单

| 契约 | 起草人 | 谁产出 | 谁使用 |
|---|---|---|---|
| `analysis` 解纹结果 | A | `/api/analyze` | A 的解纹页和 X 光；B 的工作台读其中的纹谱草稿；C 的设计卡读来源 |
| `recognition` 识纹结果 | A | `/api/recognize` | A 的知识卡；C 的设计卡 |
| `wenpu` 纹谱 | B | A 的草稿、B 的工作台和 Agent、C 的一键配套 | 所有人 |
| `diagnostic` 检查诊断 | B | 检查器；C 的服装检查也用同一格式 | B 的检查器面板和 Agent；C 的着纹页 |
| `outfit` 着纹方案 | C | C 的着纹页 | C 的 2D 排布、3D、设计卡 |
| `design` 设计记录 | C | 设计存储 | 所有页面；`/api/designs` |
| `kb-entry` 知识库条目 | C | 三个人手写 | A 的知识卡、B 的 K 类规则和以意生纹、C 的设计卡 |

原子操作 `ops` 是 `wenpu` 契约的一部分，写在 `docs/wenpu-spec.md` 里。

### 4.3 通用约定

- **坐标。** 原点在左上，x 向右，y 向下。角度用度，顺时针为正。
- **解纹结果里的坐标**是工作图的像素。工作图是框选、拉正、缩放之后的图，长边不超过 1400 像素。
- **纹谱里的位置**用单元内的比例坐标，范围是 0 到 1，不含 1。尺寸用毫米。
- **颜色**用大写的 `#RRGGBB`。
- **编号**带前缀，图片用 `img_`，解纹结果用 `an_`，识纹结果用 `rc_`，纹谱用 `wp_`，着纹方案用 `of_`，设计记录用 `ds_`。编号里不能有换行符。
- **时间**统一用 [UTC 时间格式](../contracts/utc-date-time.schema.json)，写成 `YYYY-MM-DDTHH:mm:ssZ`，例如 `2026-12-15T08:00:00Z`。年份从 `0001` 到 `9999`，`T` 和 `Z` 必须大写。秒为 `00` 到 `59`，可带 1 到 9 位小数，如 `08:00:00.123Z`。不接受空格分隔、时区偏移或闰秒。
- **文件引用**用相对地址，例如 `/files/cells/an_xxx.png`。
- **来源**在各契约里是同一个子结构 `Source`：`id`（如 `met:69767`）、`title`、`period`、`holder`、`license`、`url`。

### 4.4 `analysis` 解纹结果

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | `an_` 开头 |
| `image` | 对象 | `id`、工作图的 `width` 和 `height`、相对原图的 `scale` |
| `roi` | 对象 | `type` 是 `rect` 或 `quad`；`points` 是四个点，原图像素 |
| `composition` | 枚举 | `wallpaper`、`frieze`、`rosette`、`single`、`unknown` |
| `lattices` | 数组，最多 3 个 | 每个有基向量 `a`、`b`，`kind`（`rect`、`centered`、`hex`、`oblique`），`score`（0 到 1），`copies`（重复块数）。最优的排第一 |
| `chosen` | 整数 | 当前采用第几个候选 |
| `cell` | 对象 | 循环单元图 `image`、`width`、`height`；证据图 `evidence`；`evidence_max`；可选 `quad`，X 光高亮的花回在工作图上的四个角 |
| `symmetry` | 对象或空 | `group`、`confidence`、`ops`。每个操作有 `type`（`rot2`、`rot3`、`rot4`、`rot6`、`mirror`、`glide`）、`score`，以及位置：旋转给 `center`，镜像和滑移给 `axis`（一个点加一个方向） |
| `palette` | 数组，最多 8 个 | `hex`、`name`（可空）、`approx`、`share`（面积占比） |
| `motifs` | 数组，可空 | `id`、`bbox`、`mask`、`svg`（可空） |
| `px_per_mm` | 数字或空 | 知道实物尺寸时才有 |
| `wenpu_draft` | 纹谱 | 必须能通过检查器，且没有错误级诊断 |
| `warnings` | 字符串数组 | 例如"斜格暂不支持，已用位图近似" |
| `timing_ms` | 整数 | 分析耗时 |

### 4.5 `recognition` 识纹结果

`/api/recognize` 返回一份识纹结果。表中除标为“可省略”的字段外都要有。模型给出的母题、是否在表内的判断和判断依据，界面和导出文件都要标“AI 生成”。

| 字段 | 类型 | 说明 |
|---|---|---|
| `version` | 字符串 | `"0.1"` |
| `id` | 字符串 | `rc_` 开头，后接字母或数字 |
| `image` | 对象，可省略 | `id` 是图片编号，和同一张图的 `analysis.image.id` 一致 |
| `motifs` | 数组，最多 3 个 | 每个有 `kb`（知识库编号）、`name`（母题中文名）、`confidence`（0 到 1），按置信度从高到低排 |
| `out_of_taxonomy` | 布尔 | `true` 表示模型判断纹样不在 24 类母题内 |
| `composition` | 枚举 | 同 `analysis` |
| `rationale` | 字符串 | 模型给出的判断依据 |
| `similar` | 数组，最多 5 个 | 每件有 `source`（`Source`，须带馆藏页链接和许可）、`image`（缩略图）、`score`（0 到 1），按相似度从高到低排 |
| `period_distribution` | 数组 | 相似文物的年代标签 `label` 和件数 `count`。界面标“仅供参考”，不据此单独断代 |
| `kb_cards` | 字符串数组 | 可展示的知识卡编号，不能重复 |
| `model` | 对象 | `name` 是实际调用的模型名，`at` 是调用时间，格式见 4.3 |
| `warnings` | 字符串数组，可省略 | 识纹时的提示 |
| `timing_ms` | 非负整数，可省略 | 识纹总耗时，单位毫秒，含检索和模型调用 |

- `out_of_taxonomy` 为 `false` 时，`motifs` 给出 1 到 3 个候选。`kb_cards` 只能从 `motifs[].kb` 中选，且对应知识库条目的 `verified.status` 必须是 `verified`。这条子集规则要跨文档核对，由 `/api/recognize` 负责，schema 不检查。未核验的母题只显示“待核验”。
- `out_of_taxonomy` 为 `true` 时，`kb_cards` 必须是 `[]`。`motifs` 可以为空，也可以列出最多 3 个低置信度的表内相近参考，均不算命中。界面和设计卡须标明“不在 24 类母题内（以下为表内相近参考，AI 生成）”。

### 4.6 `wenpu` 纹谱

骨架和示例见 `docs/PLAN.md` 第 7 节，完整规格见 `docs/wenpu-spec.md`。这里只列别人必须知道的几点：

- 文档级的 `repeat`（花回，毫米）是矩形。每个图层的单元由它等分得到（`div`）。
- 母题有三种：`gen` 参数化生成器、`path` 矢量路径、`raster` 位图。位图母题用 `href` 指向图片，必须给出实际像素尺寸 `px`（宽、高）。
- 实例的 `size` 是母题宽度（毫米），高度按母题自身的宽高比计算。
- 图层类型 v0.1 有四种：`fill`、`wallpaper`、`frieze`、`rosette`。
- `frieze` 沿 x 方向重复，每行一条带，带心时相邻行错开半个周期。
- `rosette` 绕单元中心展开团花，带心时四角也放团花。
- S005 的边长由 C 从着纹方案换算到纹谱尺度，按图层编号经 `ctx.boundEdges` 传给 `check`。
- 修改纹谱只能通过原子操作。直接改 JSON 的代码不会被合并。
- `provenance` 记录父纹谱和操作日志，由 `applyOps` 自动维护。

### 4.7 `diagnostic` 检查诊断

| 字段 | 类型 | 说明 |
|---|---|---|
| `rule` | 字符串 | 规则编号，如 `C002` |
| `level` | 枚举 | `error`、`warning`、`hint` |
| `message` | 字符串 | 中文，能直接给用户和模型看 |
| `path` | 字符串，可空 | 出问题的位置，JSON 指针 |
| `suggest` | 任意，可空 | 建议值 |

规则前缀：S 结构，C 工艺，K 文化与授权，G 服装。S、C、K 归 B，G 归 C。

### 4.8 `outfit` 着纹方案

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | `of_` 开头 |
| `template` | 字符串 | `scarf`、`mamian`，或 `garmentcode:<名字>` |
| `params` | 对象 | 模板参数，毫米 |
| `patterns` | 对象 | 槽位到纹谱的映射。槽位名指向设计记录里 `wenpus` 的键 |
| `assign` | 对象 | 分区到槽位的指派，可带 `scale`、`offset`、`rotate` |
| `placement` | 对象，可空 | 每块裁片在面料上的偏移，由对花求解器写入 |
| `diagnostics` | 数组，可空 | G 类诊断 |

### 4.9 `design` 设计记录

设计记录是在页面之间流转的那个对象：解纹页创建它，工作台改它的纹谱，着纹页给它加着纹方案，设计卡把它展示出来。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | 字符串 | `ds_` 开头 |
| `name`、`created`、`updated` | 字符串 | 设计名、创建时间、更新时间。时间格式见 4.3 |
| `source` | 对象 | `image` 可空，`analysis` 为 `null` 或符合 [analysis 契约](../contracts/analysis.schema.json) 的解纹结果，`refs` 是 `Source` 数组 |
| `wenpus` | 对象 | 槽位到纹谱。`main` 必须有 |
| `outfit` | 着纹方案或空 | |
| `recognition` | 识纹结果或空 | `null` 或符合 [recognition 契约](../contracts/recognition.schema.json) 的识纹快照 |
| `steps` | 数组 | 流程级的步骤记录：`at`、`actor`（`ai` 或 `human`）、`action`、`model`（可空）、`note`（可空） |

纹谱自己的 `provenance` 记到操作级别，设计记录的 `steps` 记到步骤级别。设计卡两个都读。

12/17 契约收口前，`source.analysis` 和 `recognition` 接受任意对象。读取旧记录时（前端本地缓存和 `GET /api/designs/{id}`），不合规的这两项置为 `null`，其余内容照常显示，原始记录不改写；其他字段不合规的仍按损坏处理。新写入的设计必须完全合规。两端实现见 `contracts/index.ts` 的 `upgradeLegacyDesign` 和 `routers/designs.py` 的 `upgrade_legacy`。

### 4.10 `kb-entry` 知识库条目

YAML 文件，一条一个，放在 `data/kb/`。字段：

- `id`、`name`、`aliases`、`category`、`definition`（一句话，给模型用）
- `meaning`、`combos`、`periods`、`carriers`、`structures`
- `usage_hint`（可空，供 K003 规则使用）
- `citations`：至少一条，写到书名和页码，或机构网页链接
- `examples`：示例文物的 `Source` 编号
- `verified` 记录核验人 `by`、日期 `date` 和状态 `status`（`draft` 或 `verified`）。日期用 `YYYY-MM-DD`，年份范围同 4.3

`id` 与识纹结果的 `motifs[].kb`、`kb_cards[]` 共用编号规则 `^[a-z0-9]+(?:-[a-z0-9]+)*$(?!\n)`。每段只用小写英文字母和数字，段与段之间用一个连字符，如 `meander`、`scroll-lotus`。

只有 `status` 是 `verified` 的条目才会在界面上显示寓意解读。

### 4.11 示例文件清单

| 文件 | 谁提供 | 什么时候 |
|---|---|---|
| `wenpu/minimal-raster.json`、`wenpu/generators.json`、`wenpu/multi-layer.json` | B | 12/14，随空壳 |
| `diagnostic/samples.json` | B | 12/14 |
| `analysis/met-69767.json` 和它引用的图片 | A | 12/14 |
| `outfit/mamian-demo.json`、`outfit/scarf-demo.json` | C | 12/14 |
| `design/demo.json` | C | 12/14 |
| `kb-entry/meander.yaml` | C | 12/14 |
| `recognition/met-69767.json`、`recognition/out-of-taxonomy.json` | A | 12/15 |
| `recognition/near-references.json` | B | 12/17 |

## 5. 公共代码的对外接口

签名在 12/14 22:00 定稿。定稿时实现可以不完整，但必须在示例文件上可用。

### 5.1 `packages/wenpu`（B）

```ts
parse(json: unknown): Wenpu                      // 校验失败时抛出带位置的错误
check(w: Wenpu, ctx?: CheckContext): Diagnostic[]
renderTile(w: Wenpu, opts?: RenderOptions)
  : { svg: string; widthMm: number; heightMm: number }   // 一个无缝的花回
renderRegion(w: Wenpu, region: { widthMm: number; heightMm: number; originMm?: [number, number] },
  opts?: RenderOptions): string                  // 平铺到指定区域的 SVG
inlineImages(svg: string, load?: (url: string) => Promise<Blob>): Promise<string>
                                                 // 把外部图片换成 data URI；导出 SVG 前调用，默认用 fetch
applyOps(w: Wenpu, ops: Op[], meta?: ApplyMeta): Wenpu   // 纯函数，自动写 provenance
diff(a: Wenpu, b: Wenpu): Change[]
lineage(origin: Wenpu | null, current: Wenpu): Lineage  // 设计卡的继承、改动、步骤和署名
toText(w: Wenpu): string                         // 中文文本视图
rasterize(svg: string, pxPerMm: number): Promise<ImageBitmap>   // 浏览器里用，内部先调 inlineImages
symmetry.groups                                  // 各群的操作表
symmetry.equivalents(group, cell, point): Point[]               // C 的对花求解要用
```

`RenderOptions = { layers?: string[]; resolveHref?: (href: string) => string }`。`resolveHref` 把位图母题的 `href` 换成能加载的地址，缺省原样输出。`CheckContext`、`ApplyMeta`、`OpError`、`Change`、`Lineage` 的定义见 `docs/wenpu-spec.md`。

### 5.2 `packages/agent`（B）

```ts
runAgent(input: {
  wenpu: Wenpu
  instruction: string
  kb?: KbEntry[]
  llm: (request: ChatRequest) => Promise<ChatResponse>
  maxRounds?: number            // 默认 4
}): Promise<{ wenpu: Wenpu; ops: Op[]; diagnostics: Diagnostic[];
              rounds: number; passedFirstTry: boolean; log: AgentLog }>
```

### 5.3 `packages/ui`（B）

- 设计变量：颜色、间距、圆角、字体，都是 CSS 变量。
- 公共组件：按钮、面板、标签页、滑块、下拉、色块、提示、对话框、空状态、加载。
- 功能目录里不自己定义基础组件和颜色。缺什么提给 B。

### 5.4 应用外壳（B）

- **路由自动注册。** 每个功能目录放一个 `route.tsx`，导出路径、页面组件和导航信息。外壳自动加载，加页面不用改外壳。
- **路由表。**

| 路径 | 负责人 | 页面 |
|---|---|---|
| `/` | B | 入口 |
| `/analyze` | A | 识纹与解纹 |
| `/workbench/:designId` | B | 创纹工作台 |
| `/garment/:designId` | C | 着纹 |
| `/card/:designId` | C | 设计卡 |
| `/s/:shareId` | C | 只读分享页 |
| `/about` | C | 关于与合规 |

- **设计存储。** 页面之间只通过它传递设计记录，不另开全局状态。

```ts
createDesign(init: { name?: string; source?: Design["source"]; main: Wenpu }): Design
useDesign(id: string): Design | undefined
updateWenpu(id: string, slot: string, next: Wenpu, step?: Step): void
setOutfit(id: string, outfit: Outfit | null, step?: Step): void
setRecognition(id: string, r: Recognition): void
exportDesign(id: string): Design
```

### 5.5 视觉服务骨架（A）

- `app/main.py` 自动加载 `app/routers/` 下每个文件里的 `router`。加接口只需要加文件。
- `app/core/` 提供：设置（读 `.env`）、访问码校验、统一错误格式、模型客户端、文件存储、契约校验。
- C 只在 `app/routers/` 下加 `designs.py` 和 `kb.py`，不改 `core`。
- 运行时数据都写到 `var/`：上传的图、循环单元图、设计记录、缓存、用量日志。

### 5.6 部署（C）

`deploy/` 下放 Docker Compose 和 Caddy 配置。公网地址、访问码、额度上限由 C 管。

## 6. HTTP 接口清单

| 方法和路径 | 负责人 | 输入 | 输出 |
|---|---|---|---|
| `GET /api/health` | A | 无 | `ok`、版本 |
| `POST /api/analyze` | A | 图片、框选、可选的破损涂抹 | `analysis` |
| `POST /api/analyze/{id}/choose` | A | 候选序号 | 重算后的 `analysis` |
| `POST /api/analyze/{id}/motif` | A | 点选位置 | 一个母题 |
| `POST /api/recognize` | A | 图片、可选的框选 | `recognition` |
| `POST /api/restore` | A | P1 | P1 |
| `POST /api/llm/chat` | A | OpenAI 兼容的请求体，`model` 只能是 `vision` 或 `text` | OpenAI 兼容的响应 |
| `POST /api/image/edit` | A | P1 | P1 |
| `POST /api/designs` | C | `design` | 编号和分享地址 |
| `GET /api/designs/{id}` | C | 无 | `design` |
| `GET /api/kb` | C | 无 | 全部知识库条目 |
| `GET /files/{path}` | A | 无 | 静态文件 |

- 设置了 `ACCESS_CODE` 时，除 `GET` 以外的请求都要带请求头 `X-Access-Code`。
- 出错时返回对应的状态码和 `{ "error": { "code": "...", "message": "..." } }`。
- 接口的进出数据都要通过契约校验。

## 7. 协作流程

### 7.1 分支与合并

- main 只能通过合并请求进入，任何人都不能直接推送，包括仓库所有者。
- 每个合并请求至少要有另一个人批准才能合并。作者不能批准自己的合并请求。这两条由 GitHub 的分支保护强制执行。
- 只动自己目录的，另外两人任意一人批准即可。动到别人目录的，必须由那个目录的负责人批准。这一条目前靠约定。
- 分支名：`a/<主题>`、`b/<主题>`、`c/<主题>`。
- 一个合并请求只做一件事，尽量小，让评审的人半小时内能看完。`pnpm check` 必须通过。
- 合并请求里写明三件事：对应任务书的哪一项验收、改了哪些目录、怎么验证。
- 评审要快。白天收到评审请求，30 分钟内回应；晚上的在站会前清掉。评审卡住进度时在群里直接点名。
- 改契约的合并请求，标题以 `contract:` 开头，并在群里说一声。
- 仓库的第一次提交（初始化）是直接进 main 的，用来把分支建出来。这是唯一的例外，此后一律走合并请求。

### 7.2 仓库设置（仓库所有者操作）

- [x] 给 main 建分支保护规则（12/14 已建）
- [x] 另外两位成员已加入为协作者，有写权限（12/14）
- [ ] 建 `.github/CODEOWNERS`，按第 3 节的归属填入三个人的用户名（随空壳）
- [x] 试一次直接推送，确认被拒绝（12/14 已验证）

分支保护规则当前的设置：

| 设置 | 值 |
|---|---|
| 适用分支 | `main` |
| 必须通过合并请求 | 是 |
| 需要的批准数 | 1 |
| 对管理员同样生效 | 是 |
| 允许强制推送 | 否 |
| 允许删除分支 | 否 |
| 要求检查通过 | 不开。私有仓库的 Actions 分钟数有限，不接 CI；合并前由作者在本地跑 `pnpm check`，并把结果写进合并请求 |
| 要求负责人批准 | 暂未开。CODEOWNERS 填好之后再决定要不要开 |

12/14 已验证：直接推送到 main 被拒绝，提示必须通过合并请求。

### 7.3 每晚集成

- 22:00 站会，15 分钟。
- C 在 main 上跑 `pnpm e2e`，再拿 5 张精选图手动把五步走一遍，结果发群。
- 卡在哪一步，那一步的负责人当晚修好。
- 通过后打 tag：`nightly-1214`、`nightly-1215`，依此类推。

### 7.4 被卡住时

等别人的交付超过 2 小时，就先用示例文件顶上继续做，并在群里说一声。不要去改别人的代码。

### 7.5 提交信息

前缀用 `feat`、`fix`、`contract`、`chore`、`docs`，括号里写范围，例如 `feat(analyze): 候选晶格切换`。正文中英文都可以。

## 8. AGENTS.md 要点

`AGENTS.md` 由 B 维护，内容以下面几条为准。每个人开 AI 会话时，先让它读 `AGENTS.md`、本文件和自己的任务书。

1. 只改任务书里列出的目录。需要改别的目录时停下来，把需求写成给负责人的一段话，不要动手。
2. 不改 `contracts/`。要改契约先提出来。
3. 不绕过公共接口：不直接改纹谱的 JSON，不另开全局状态，不自定义基础组件。
4. 新增依赖前先看现有的够不够用。确实要加，选发布满 7 天的版本，并登记到 `docs/compliance.md`。
5. 遵守第 2.2 节的跨平台规则。
6. 不提交密钥，不把用户上传的图片写进仓库。
7. 知识内容不许编造。知识库只写有引文的内容，拿不准就留空并标 `draft`。
8. 每完成一个验收项就跑一次 `pnpm check`。
9. 所有 AI 生成的图片和文字，在界面和导出文件上都要带标识。

## 9. "完成"的统一定义

一个功能切片合进 main，要同时满足：

1. 在示例文件上能跑，并且至少在 3 张精选真图上人工验过。
2. 进出的数据都通过契约校验。
3. 有测试。公共包必须有单元测试；服务接口至少有一个用示例文件的测试；页面至少有一个能渲染示例数据的冒烟测试。
4. `pnpm check` 通过。
5. 加载中、空数据、出错三种状态都有界面。
6. 带 AI 生成内容的输出有标识。
7. 新依赖已登记到 `docs/compliance.md`。
8. 功能目录里有 README，别人照着五行以内的说明能跑起来。
9. 没有碰别人的目录，或者已经由负责人审过。

## 10. 基座验收清单

| 项 | 负责人 | 期限 |
|---|---|---|
| 分支保护规则 | 仓库所有者 | 12/14 已建并验证 |
| 协作者邀请 | 仓库所有者 | 12/14 已完成 |
| `.github/CODEOWNERS` | B | 12/14，随空壳 |
| 空壳：`pnpm setup`、`pnpm dev` 在 Windows 和 macOS 上都能起来，能看到外壳和各功能的占位页面 | B | 12/14 |
| 路由自动注册、设计存储可用 | B | 12/14 |
| `pnpm check` 接好全部检查（不接 CI，合并前由作者在本地运行） | B | 12/14 |
| `AGENTS.md`、`.gitattributes`、`.env.example`、合并请求模板 | B | 12/14 |
| 服务骨架：`/api/health`、路由自动加载、访问码、错误格式 | A | 12/14 |
| `/api/llm/chat` 和 `pnpm ping:llm` | A | 12/15 |
| 七份契约的 schema 和示例文件 | 各起草人，B 把关 | 12/14 22:00 |
| 契约测试在 TypeScript 和 Python 两边通过 | B、A | 12/14 |
| 第 5.1 节的接口签名定稿，在示例文件上可用 | B | 12/14 22:00 |
| `docs/compliance.md`、`docs/ai-usage-log.md` 模板 | C | 12/14 |
| `pnpm e2e` 对着示例文件跑通 | C | 12/15 |

12/14 22:00 全部契约合入 main 后，打 tag `base-v0.1`。

## 11. 冻结与变更

- 冻结之后改契约或第 5 节的接口签名，需要三个人都同意。
- 加可选字段不算破坏性改动，起草人和 B 同意即可。
- 改了契约，要同时改 schema、示例文件和 `version`，并在本文件末尾记一笔。

## 变更记录

- v0.1 · 2026-12-14：初稿。
- v0.1 · 2026-12-14：角色定下：A 是 `@llzchff`，B 是 `@ninjaz0`，C 是 `@llllllgc`。两位成员已加入仓库。
- v0.1 · 2026-12-14：main 已建分支保护规则。协作流程改为：所有合并请求至少一人批准，不再有"自己目录自己合"。
- v0.1 · 2026-12-14：不接 CI，因为私有仓库的 Actions 分钟数有限。合并前由作者在本地跑 `pnpm check`；每个里程碑前按 2.2 节在 Windows 和 macOS 上各手动跑一遍。
- v0.1 · 2026-12-14：冻结前的起草修改，补齐纹谱的位图尺寸、图层语义、原子操作和溯源，更新渲染接口与开发代理，`version` 仍为 `"0.1"`。
- v0.1 · 2026-12-15 合入 C 起草的 `outfit`、`design`、`kb-entry` 契约和四份示例。`design.source.refs` 复用 `Source`，`source.analysis` 和 `recognition` 暂接受对象或 null。
- v0.1 · 2026-12-15 第 5.1 节新增 `lineage`，按原谱和当前纹谱生成设计卡溯源摘要。保留 `diff` 及现有接口，契约不变。
- v0.1 · 2026-12-17 补齐表外识纹结果的知识卡和相近参考规则。设计快照引用解纹和识纹契约，知识库编号与识纹共用规则，设计、识纹和纹谱统一校验 UTC 时间。
- v0.1 · 2026-12-17 统一两端对编号、色值、群名、图片地址和诊断规则中换行符的处理。知识库核验日期也从 0001 年起算。
- v0.1 · 2026-12-17 版本保持 `"0.1"`：`base-v0.1` 标签尚未打，`design` 原文写明这两项是「暂接受对象或 null」，这次属于收口而非冻结后的变更；生产代码只写入服务端校验过的完整解纹结果，`setRecognition` 尚无生产调用。旧设计按 4.9 节在读取时迁移。A、B、C 三人已在 #35 上确认。
- v0.1 · 2026-12-17 `analysis.cell` 新增可选字段 `quad`，标出 X 光高亮的花回，A 起草、B 同意，随 #30 合入。旧记录可以没有。`design` 嵌套引用 `analysis`，生成的类型一并更新。`version` 仍为 `"0.1"`，此后按第 11 节打 `base-v0.1` 冻结。
