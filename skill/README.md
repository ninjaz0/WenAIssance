# WorkBuddy 纹谱技能（F13）

将 `WenAIssance` 的纹谱命令行（`check` / `render` / `text`）与本地视觉服务解纹接口（`POST /api/analyze`）封装为 WorkBuddy / CodeBuddy 标准 Skill，可在对话里一句话调用。

## 快速运行（5 行上手）

1. 在仓库根目录执行 `pnpm setup` 安装依赖。
2. 将 `skill/wenpu` 复制到 `.codebuddy/skills/wenpu`（项目级）或 `~/.workbuddy/skills/wenpu`（用户级），或打包 ZIP 在 WorkBuddy 客户端导入。
3. 在 WorkBuddy 中打开本仓库根目录，输入：`帮我检查 contracts/fixtures/wenpu/generators.json 并把渲染图导出到 var/gen.svg`（包装脚本会自动创建尚不存在的 `var/` 目录）。
4. 如需体验图片解纹，先在仓库根目录运行 `pnpm dev` 启动本地 8000 端口服务，再在对话中指定本地纹样图片发起解纹。

## 目录结构与规范依据

```text
skill/
├── README.md                     # 安装、试用与 F13 人工验收说明
├── wenpu.test.mjs                # 包装脚本、契约校验、重定向拦截、AI 标识与元数据自动化测试
└── wenpu/                        # 技能包根目录（可直接复制或打包为 ZIP）
    ├── SKILL.md                  # 技能元数据（name / description）与工作流指令
    ├── scripts/
    │   ├── wenpu.mjs             # 跨平台纹谱 CLI 包装器（自动创建输出目录，为 AI 纹谱写入角标与元数据）
    │   ├── ai-label.mjs          # SVG <metadata>/可见角标与 PNG iTXt/tEXt 数据块注入（内置 zlib.crc32）
    │   ├── analyze.mjs           # 跨平台解纹脚本（防覆盖原图、拒绝 3xx 跳转、validateAnalysis 契约校验）
    │   └── repo.mjs              # 仓库根目录定位与跨平台规范路径比对辅助
    └── references/
        └── rules.md              # S/C/K 检查规则速查表与仓库内置示例纹谱清单
```

本技能遵循腾讯 WorkBuddy / CodeBuddy 官方技能包规范（兼容 Agent Skills 的 `SKILL.md` + `scripts/` + `references/` 目录格式）：

- 腾讯云 WorkBuddy 官方文档《WorkBuddy Enterprise > WorkBuddy > 使用说明 > 技能》：<https://cloud.tencent.com/document/product/1831/134432>
- 腾讯云 CodeBuddy IDE 官方文档《WorkBuddy Enterprise > CodeBuddy > CodeBuddy IDE > 高级功能 > Skills》：<https://cloud.tencent.com/document/product/1831/137452>
- 腾讯云 CodeBuddy Code 官方文档《WorkBuddy Enterprise > CodeBuddy > CodeBuddy Code > 高级功能 > Skills 功能》：<https://cloud.tencent.com/document/product/1831/137020>
- 桌面端用户目录 `~/.workbuddy/skills/` 与本地打包导入实测参考（腾讯云开发者社区）：<https://cloud.tencent.com/developer/article/2693324>

> 说明：上述腾讯云官方产品文档已核实 `SKILL.md`（必需 `name` 与 `description` YAML 头部加 Markdown 正文）及 `scripts/`、`references/` 资源目录规范，并说明了项目级 `.codebuddy/skills/`、用户级 `~/.codebuddy/skills/` 目录加载以及 WorkBuddy 客户端“专家·技能·连接器 → 添加技能 → 上传技能”导入本地技能包入口。客户端文件选择器对 `.zip` 压缩包与目录的具体交互细节因桌面客户端版本可能略有差异，请在装有 WorkBuddy 桌面端的机器上按下方两种方式之一安装并完成人工验收。

## 安装到 WorkBuddy 的方法

安装前请确保本机已克隆 `WenAIssance` 仓库，并在仓库根目录执行过一次 `pnpm setup`。

### 方式一：复制到技能目录（推荐本地开发联调）

- **项目级安装**（用 WorkBuddy / CodeBuddy 直接打开本仓库时自动识别，优先级最高）：
  将 `skill/wenpu` 整个目录复制到仓库根目录下的 `.codebuddy/skills/wenpu`（注意不要把本地临时目录提交进 Git）。
- **用户级全局安装**：
  将 `skill/wenpu` 整个目录复制到用户主目录下的技能目录：
  - macOS：`~/.workbuddy/skills/wenpu`（若同时使用 CodeBuddy，也可复制到 `~/.codebuddy/skills/wenpu`）
  - Windows：`%USERPROFILE%\.workbuddy\skills\wenpu`（或 `%USERPROFILE%\.codebuddy\skills\wenpu`）

  复制完成后重启或刷新 WorkBuddy 客户端。若对话的工作目录不在 `WenAIssance` 仓库内，请配置环境变量 `WENPU_REPO` 为本仓库根目录的绝对路径。

### 方式二：打包 ZIP 从 WorkBuddy 界面上传导入

1. 将 `skill/wenpu` 目录打包为 `wenpu.zip`（确保压缩包内包含 `SKILL.md`、`scripts/` 和 `references/`）。
2. 打开 **WorkBuddy 桌面客户端**，在左侧边栏单击 **专家·技能·连接器** 图标。
3. 单击 **添加技能** → 选择 **上传技能**，将 `wenpu.zip` 拖拽或选择导入，并确认该技能处于 **已启用** 状态。

## 示例提问（一句话调用）

在 WorkBuddy 中打开 `WenAIssance` 仓库根目录后，可直接输入以下句子试用：

- **检查通过示例**：
  `帮我检查 contracts/fixtures/wenpu/generators.json 这份纹谱是否合规。`
- **检查告警与建议值解释**：
  `检查 contracts/fixtures/wenpu/minimal-raster.json，用中文解释每条诊断的规则编号、位置和建议值。`
- **渲染导出 SVG / PNG**：
  `把 contracts/fixtures/wenpu/multi-layer.json 渲染成 300 dpi 的 PNG，保存到 var/multi-layer.png，并告诉我输出路径。`
- **导出含 AI 溯源纹谱并同时保留无缝花回**：
  `把 contracts/fixtures/wenpu/derived.json 导出到 var/derived.png，并另存一份无缝花回到 var/derived-tile.png。`
- **查看文本视图**：
  `打印 contracts/fixtures/wenpu/frieze-rosette.json 的纹谱中文文本视图。`
- **调用本地解纹接口**（需先启动 `pnpm dev`；若服务端设了 `ACCESS_CODE`，需在环境变量中设置 `WENPU_ACCESS_CODE`）：
  `调用本地解纹服务分析 contracts/fixtures/analysis/met-69767-cell.png，总结构图、对称信息和色卡。`

## F13 人工验收步骤

对照 `docs/tasks/B-wenpu-create.md` 中 F13 的验收标准（**“在 WorkBuddy 里能调用 `wenpu check` 和 `wenpu render`”**），按以下步骤逐项核验：

1. **准备环境**：在 `WenAIssance` 仓库根目录执行 `pnpm setup`，确保依赖安装成功（无需预先手工建 `var/` 目录）。
2. **加载技能**：按上文“安装到 WorkBuddy 的方法”导入并启用 `wenpu` 技能，在 WorkBuddy 中以 `WenAIssance` 仓库根目录作为当前项目工作区开启新对话。
3. **验收 `wenpu check`（正常与告警两例）**：
   - 输入：`请检查 contracts/fixtures/wenpu/generators.json`。确认 WorkBuddy 自动触发 `wenpu` 技能、调用 `wenpu.mjs check` 并返回“检查通过，未发现问题”。
   - 输入：`请检查 contracts/fixtures/wenpu/minimal-raster.json 并解释问题`。确认 WorkBuddy 指出 `C004` 警告（位置 `/layers/0/items/0/size`，建议宽度约 `1.35` 毫米）及 `S004` 警告（位置 `/layers`，非底色覆盖率 `100.0%`）。
4. **验收 `wenpu render`（全新目录首次导出与 AI 标识）**：
   - 输入：`把 contracts/fixtures/wenpu/generators.json 渲染到 var/f13-check.svg，再导出一份 150 dpi 的 PNG 到 var/f13-check.png`。确认即使 `var/` 原本不存在，脚本也会自动创建并成功导出两份无角标文件。
   - 输入：`把含 AI 步骤的 contracts/fixtures/wenpu/derived.json 导出到 var/f13-ai.svg 和 150 dpi 的 var/f13-ai.png，并用 --tile-out 另存无缝花回`。确认 `var/f13-ai.svg` 与 `var/f13-ai.png` 右下角均带可见 **「AI 生成」** 角标且含文件元数据（可运行 `node scripts/e2e-metadata.mjs var/f13-ai.svg var/f13-ai.png` 验证），而 `--tile-out` 输出文件保持无角标无缝花回。
5. **（可选）验收解纹接口调用**：
   - 在终端执行 `pnpm dev` 启动本地服务（8000 端口），在 WorkBuddy 中要求对本地测试纹样图执行解纹，确认 `analyze.mjs` 仅直连 `http://localhost:8000/api/analyze`（拒绝任何 3xx 重定向与覆盖原图的 `--out`）、通过 `validateAnalysis` 契约校验后输出结果，且 AI 归纳解读带有“AI 生成”标识。
