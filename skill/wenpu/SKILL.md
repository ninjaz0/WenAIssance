---
name: wenpu
description: 纹艺复兴（WenAIssance）纹谱与解纹技能。当用户请求检查纹谱（wenpu check、校验结构/工艺/文化规则、解释诊断）、渲染纹谱（wenpu render、导出花回或平铺区域 SVG/PNG）、查看纹谱中文文本视图（wenpu text），或调用本地视觉服务对纹样图片做解纹分析（POST /api/analyze）时触发。不用于无关的通用修图或非纹谱 JSON 校验。
---

# 纹谱检查、渲染与解纹指南

本技能将 `WenAIssance` 仓库的纹谱命令行工具（`packages/wenpu/src/cli.ts`）与本地视觉服务解纹接口（`POST /api/analyze`）封装为跨平台 Node 脚本，供 WorkBuddy / CodeBuddy 直接调用。

## 前置条件与安全红线

1. **运行目录与依赖准备**：请在 `WenAIssance` 仓库根目录下执行命令（若当前工作目录不在仓库内，必须设置环境变量 `WENPU_REPO` 指向仓库根目录），并确保已预先在仓库根目录运行过 `pnpm setup` 完成工作区依赖安装。
2. **跨平台脚本调用**：一律通过 `node` 调用本技能 `scripts/` 下的 `.mjs` 脚本（若技能安装在 `~/.workbuddy/skills/wenpu` 等用户目录，请将下方示例中的 `skill/wenpu/scripts/...` 替换为本技能实际所在目录下的 `scripts/...`），不要编写平台专用的 shell 脚本。
3. **用户图片隐私边界**：调用解纹能力时，**严禁将用户图片发送到所配置视觉服务（`WENPU_API_BASE`，默认 `http://localhost:8000`）以外的任何地址**。`analyze.mjs` 强制启用 `redirect: "error"` 拒绝一切 HTTP 3xx 跳转（含跨源 307/308），避免上传图片与 `X-Access-Code` 被转发；并在上传前校验 `--out` 与输入图片路径，禁止覆盖原图。不得将用户上传图片或密钥写入 Git 跟踪目录，临时导出文件统一放入仓库 `var/` 或系统临时目录。
4. **AI 生成内容标识（`AGENTS.md` 第 9 条、`docs/PLAN.md` 第 13.2 节）**：凡由 AI 生成或整理输出的解读文字、修改建议及含 AI 生成成分（`provenance.ai` 非空）的导出文件，在回复界面与导出文件上均须显式标注 **「AI 生成」**（`wenpu.mjs render` 会自动写入可见「AI 生成」角标及 SVG `<metadata>` / PNG `iTXt`、`tEXt` 元数据块）；涉及年代、纹样寓意时须同时标注 **「仅供参考」** 并仅引用已核验出处，严禁编造无引文的知识内容。
5. **不直接手改纹谱 JSON（`AGENTS.md` 第 3 条）**：若检查发现问题且用户希望修改纹谱，只能说明建议值或通过 `packages/wenpu` 的 `applyOps` 原子操作修改并记录 `provenance`，不得直接手改纹谱 JSON 字段。

---

## 工作流 A：检查纹谱并解释诊断（`check`）

当用户要求“检查纹谱”“看看这份纹谱合不合规”或解释报错时：

1. 执行检查命令（需要结构化字段时加 `--json`）：

   ```text
   node skill/wenpu/scripts/wenpu.mjs check <纹谱文件路径>
   node skill/wenpu/scripts/wenpu.mjs check <纹谱文件路径> --json
   ```

2. 判读退出码与结果：
   - 退出码 `0` 且无诊断：告知用户纹谱已通过 JSON Schema 与全部业务规则检查。
   - 退出码 `0` 但有 `warning` / `hint`，或退出码 `1`（存在 `error` 级诊断或 Schema 解析错误）：按需查阅本技能目录下的 `references/rules.md`，用通俗中文逐条解释每项诊断：
     - **规则编号与级别**：如 `S001`（错误）、`C004`（警告）、`K003`（提示）。
     - **位置（`path`）**：将 JSON 指针转化为易懂描述（例如 `/repeat/w` → 花回宽度，`/layers/1/items/0/size` → 第 2 个图层第 1 个实例的宽度毫米数）。
     - **问题描述（`message`）**：直接复述并解释触发原因（如对称群与单元长宽比不相容、圆网周长无法整除花回高度、位图分辨率不足等）。
     - **建议值（`suggest`）**：若 `suggest` 不为 `null`，明确列出可直接采用的建议数值、布尔值或可用编号列表。

---

## 工作流 B：渲染纹谱为 SVG 或 PNG（`render`）

当用户要求“渲染纹谱”“导出纹样图片”“平铺一块区域看看效果”时：

1. 执行渲染命令（建议用 `--out` 指向 `var/` 下的路径；若父目录如 `var/` 尚不存在，`wenpu.mjs` 会在导出前自动创建，且拒绝覆盖输入纹谱 JSON）：

   ```text
   node skill/wenpu/scripts/wenpu.mjs render <纹谱文件路径> --out var/preview.svg
   node skill/wenpu/scripts/wenpu.mjs render <纹谱文件路径> --png --dpi 300 --out var/preview.png
   node skill/wenpu/scripts/wenpu.mjs render <纹谱文件路径> --png --region 160x160 --dpi 300 --out var/region.png
   node skill/wenpu/scripts/wenpu.mjs render <纹谱文件路径> --out var/preview.svg --tile-out var/preview-tile.svg
   ```

2. 参数与 AI 标识约定：
   - 不加 `--png` 时导出内联图片的 SVG；加 `--png` 时栅格化导出 PNG。
   - `--dpi <数值>`：正数，指定输出分辨率（省略时取纹谱 `craft.dpi`，缺省为 `300`）。
   - `--region <宽x高>`：以毫米为单位平铺并裁切指定区域（如 `160x160`），省略时导出单个花回。
   - **AI 导出标识自动随文件保留**：当纹谱的 `provenance.ai` 非空（如 `contracts/fixtures/wenpu/derived.json`）时，`wenpu.mjs` 会自动在导出的 SVG 右下角叠加 **「AI 生成」** 可见角标并写入 `<metadata>` 元素，在导出的 PNG 右下角绘制 **「AI 生成」** 可见角标并写入 `iTXt`（`Description`、`AIGC`）与 `tEXt` 元数据块；不含 `provenance.ai` 的纹谱保持原样无角标。
   - **保留原始无缝花回用于平铺**：若需同时保存不带角标的无缝花回供重复平铺，传入 `--tile-out <路径>` 另存无缝花回（主 `--out` 仍保留完整 AI 标识）；仅在内部生成平铺底图时也可显式加 `--unlabeled` 导出无角标花回。
   - 注意：若纹谱中的位图母题 `href` 以 `/files/` 开头（来自视觉服务在线解纹草稿），命令行离线渲染前需先从所配置的视觉服务下载该图片到本地并改为相对纹谱文件的路径，或在前端工作台预览。
3. 命令成功后，向用户清楚展示导出的输出文件完整路径（如脚本打印的 `已导出 ...`）；若该纹谱包含 AI 创作步骤（`provenance.ai` 非空），说明导出文件已内嵌 **「AI 生成」** 角标与元数据，并在回复文字中同样标注 **「AI 生成」**。

---

## 工作流 C：打印纹谱中文文本视图（`text`）

当用户想快速了解一份纹谱的结构、色卡、母题和图层配置时：

```text
node skill/wenpu/scripts/wenpu.mjs text <纹谱文件路径>
```

直接展示输出的中文文本视图，帮助用户核对花回尺寸、色卡编号、母题类型、各图层对称群及溯源记录。

---

## 工作流 D：调用解纹 HTTP 接口（`POST /api/analyze`）

当用户提供一张本地纹样照片并要求“解纹”“提取花回/对称群/色卡/纹谱草稿”时：

1. **确认本地/指定视觉服务在线**：该能力调用运行中的 `services/vision` 服务（通常在仓库根目录通过 `pnpm dev` 启动，默认地址为 `http://localhost:8000`）。
   - 服务基地址通过环境变量 `WENPU_API_BASE` 配置（缺省 `http://localhost:8000`）。
   - 若服务端启用了 `ACCESS_CODE`，非 `GET` 请求必须携带请求头 `X-Access-Code`。请通过环境变量 `WENPU_ACCESS_CODE`（或 `ACCESS_CODE`）传入，**严禁在日志或回复中回显访问码明文**。
2. **通过内置封装脚本发送请求**：

   ```text
   node skill/wenpu/scripts/analyze.mjs <图片路径> [--roi <JSON>] [--px-per-mm <数值>] [--source <JSON>] [--out var/analysis.json]
   ```

   脚本对应的真实接口为 `POST ${WENPU_API_BASE}/api/analyze`（`multipart/form-data`，定义见 `services/vision/app/routers/analyze.py`），仅支持以下真实字段，切勿编造其他参数：
   - `file`（必填）：纹样图片文件（支持 JPG、PNG、WebP，大小不超过 25 MB）。
   - `roi`（可选）：框选区域 JSON 字符串，格式为 `{"type":"rect"|"quad","points":[[x,y],[x,y],[x,y],[x,y]]}`，坐标单位为原图像素；省略时默认分析整张图。
   - `px_per_mm`（可选）：大于 0 的有限数字，表示已知实物尺寸时工作图每毫米对应的像素数。
   - `source`（可选）：图片出处 JSON 字符串，需符合 `contracts/source.schema.json`（含 `id`、`title`、`period`、`holder`、`license`、`url`）。

   脚本内置三项安全与正确性保护：
   - **原图防覆盖**：上传前规范化比对输入图片与 `--out` 路径（含符号链接、硬链接与大小写不敏感文件系统），指向同一文件时立即报错退出，绝不改动原图字节。
   - **禁止重定向转发**：请求固定设置 `redirect: "error"`，遇到任何 3xx 跳转（含 307/308）立即中止并报中文错误，绝不把图片或 `X-Access-Code` 转发到其他服务。
   - **契约校验与自动建目录**：HTTP 200 响应在落盘和打印前必须通过 `@wenaissance/contracts` 的 `validateAnalysis` 校验；无效响应（如 `[]`、`{}` 或缺字段对象）以非零码退出且绝不覆盖已有 `--out` 文件；校验通过后若 `--out` 的父目录（如 `var/`）不存在会自动创建。

3. **解读响应与错误处理**：
   - 成功时接口返回符合 `analysis` 契约的 JSON，包含 `id`（`an_` 前缀）、`composition`（构图类型）、`lattices`（最多 3 个候选晶格与得分）、`chosen`、`cell`（循环单元与证据图路径）、`symmetry`（对称群、置信度与对称操作）、`palette`（最多 8 色及近似传统色名）、`wenpu_draft`（可直接通过检查器的纹谱草稿）和 `warnings`。向用户总结结果时，凡由 AI 归纳的说明须标注 **「AI 生成」**。
   - 出错时服务返回 `{"error": {"code": "...", "message": "..."}}`，`analyze.mjs` 会输出中文错误说明，请据此引导用户排查：
     - `401 unauthorized`：缺少或错误的访问码（检查 `WENPU_ACCESS_CODE` / 请求头 `X-Access-Code`）。
     - `413 too_large`：上传图片超过 25 MB。
     - `422 invalid_input` / `422 bad_image`：`roi`、`px_per_mm`、`source` 格式不合法，或图片无法解码。
     - `429 budget_exhausted` / `429 rate_limited`：服务端当日模型调用额度（`DAILY_BUDGET`）已用完或请求受限。
     - `502`（`llm_unreachable` / `llm_timeout` / `llm_error` / `llm_bad_response`）或 `503`（`llm_not_configured`）：上游模型不可用、超时或服务端尚未配置模型接口。

---

## 快速自检示例

在仓库根目录下，可用内置示例纹谱（详见 `references/rules.md`）验证工具链：

```text
node skill/wenpu/scripts/wenpu.mjs check contracts/fixtures/wenpu/generators.json
node skill/wenpu/scripts/wenpu.mjs render contracts/fixtures/wenpu/multi-layer.json --out var/multi-layer.svg
node skill/wenpu/scripts/wenpu.mjs render contracts/fixtures/wenpu/derived.json --png --dpi 150 --out var/derived.png --tile-out var/derived-tile.png
node skill/wenpu/scripts/wenpu.mjs text contracts/fixtures/wenpu/frieze-rosette.json
```
