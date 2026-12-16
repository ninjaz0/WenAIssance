# 纹谱检查规则与示例速查表

本表整理自 `packages/wenpu/src/check/` 与 `docs/wenpu-spec.md` 第 7 节。`wenpu check` 先通过 `parse` 校验 `contracts/wenpu.schema.json`，再运行下列业务规则；存在任意 `error` 级诊断时命令行退出码为 `1`，仅有 `warning` 或 `hint` 时退出码为 `0`。

## 1. 结构规则（S 类）

| 规则 | 级别 | 常见 `path` | 触发条件 | `suggest`（建议值） |
|---|---|---|---|---|
| `S001` | `error` | `/repeat/w` 或 `/layers/{i}/centered` | 壁纸图层单元高宽比与对称群不符（如 `p4`/`p4m`/`p4g` 要求正方形 `h = w`，`p3`/`p3m1`/`p31m`/`p6`/`p6m` 要求 `h = √3 × w`，容差 0.1%）；或不允许带心的群开启了 `centered`；或带心带饰（`frieze`）行数 `ny` 为奇数 | 比例不符时给保持 `repeat.h` 不变的新花回宽度数值；带心不合法时给 `false` |
| `S002` | `error` | 引用字段（如 `/layers/{i}/items/{j}/motif`）或重复项 `/…/{i}/id` | 引用的母题、颜色、生成器、图层或来源编号不存在；或 `palette`、`sources`、`layers` 内出现重复 `id` | 引用缺失时给当前可用编号数组；编号重复时为 `null` |
| `S003` | `warning` | `/layers/{i}/items/{j}/at` | 同一实例与自身对称像的外框重叠面积超过自身面积的 50% | `null`（提示移动或缩小实例） |
| `S004` | `warning` | `/layers` | 非底色图层合成后的花回覆盖率低于 5% 或高于 95% | `null`（提示增加或降低密度） |
| `S005` | `error` | `/repeat/w` | 带饰图层绑定的边长（着纹联动时经 `ctx.boundEdges` 传入）不能被单元周期 `repeat.w / nx` 整除 | `{ "period": 新周期, "repeat": { "w": 新花回宽 } }` |
| `S006` | `warning` | `/layers/{i}/items` | 单个单元按群操作和格点展开后超过 2000 个实例 | `null`（提示减少实例或降低群阶） |

## 2. 工艺规则（C 类）

| 规则 | 级别 | 常见 `path` | 触发条件 | `suggest`（建议值） |
|---|---|---|---|---|
| `C001` | `error` | `/palette` | 底色与非零透明度图层实例实际使用的色卡颜色数超过 `craft.max_colors` | `null` |
| `C002` | `error` | `/repeat/h` | `craft.process === "rotary"`（圆网印花）时，花回高度 `repeat.h` 不能整除圆网周长 `craft.screen_mm`（缺省 640 毫米） | 修正后的花回高度数值 `screen_mm / round(screen_mm / repeat.h)` |
| `C003` | `warning` | `/craft/min_line_mm` | 按目标 `craft.dpi`（缺省 300）栅格化扫描估计的矢量最小线宽或间隙小于 `craft.min_line_mm` | `null`（消息中给出估计毫米值与工艺下限） |
| `C004` | `warning` | `/layers/{i}/items/{j}/size` | 位图母题实例的实际分辨率 `px[0] / size < dpi / 25.4`（低于目标 `craft.dpi`，缺省 300 dpi） | 该目标 dpi 下允许的最大实例宽度 `px[0] × 25.4 / dpi`（毫米） |

## 3. 文化、授权与溯源规则（K 类）

| 规则 | 级别 | 常见 `path` | 触发条件 | `suggest`（建议值） |
|---|---|---|---|---|
| `K001` | `error` | `/sources/{i}/license` 或 `/sources/{i}/url` | 来源缺少 `license`，或非自有来源（`license !== "own"`）缺少 `url` | `null`（需人工补齐出处与许可） |
| `K002` | `warning` | `/sources/{i}/license` | 来源已填 `license`，但既非 `"own"` 也非 `"CC0"` | `null`（提示人工确认该许可是否允许本次用途） |
| `K003` | `hint` | `/motifs/{id}/kb` | 母题关联的知识库条目（传入 `ctx.kb` 且状态为 `verified`）含有 `usage_hint` 与引文 | `{ "usage_hint": "...", "citations": [...] }` |
| `K004` | `error` | `/provenance/ops/{i}` 或 `/provenance/ai|human/{i}/ops` | `provenance.ops` 中存在未被任何步骤区间覆盖的操作，或步骤区间为空、倒置、越界、重叠 | `null` |

## 4. 仓库内置示例纹谱路径

以下路径均相对于 `WenAIssance` 仓库根目录，可直接用于试跑与验收：

- `contracts/fixtures/wenpu/generators.json`：回纹（`meander`）与团花（`rosette`）参数化生成器示例，`check` 零诊断通过，适合快速体验检查、渲染与文本视图。
- `contracts/fixtures/wenpu/multi-layer.json`：底色、`p4` 回纹暗纹层与 `p1` 矢量主纹三层叠加示例，`check` 零诊断通过。
- `contracts/fixtures/wenpu/frieze-rosette.json`：带心 `p11g` 二方连续回纹与 `D6` 团花复合示例，`check` 零诊断通过。
- `contracts/fixtures/wenpu/derived.json`：含 18 条原子操作及 AI、人工两步完整溯源的派生示例（来源为「自绘回纹」，许可为 `own`，`check` 返回 `[]` 零诊断通过，退出码为 `0`；因 `provenance.ai` 非空，用 `wenpu.mjs render` 导出 SVG/PNG 时会自动写入「AI 生成」可见角标与文件元数据）。
- `contracts/fixtures/wenpu/minimal-raster.json`：16×16 像素本地位图 `diamond.png` 放大到 80 毫米花回的位图示例（会触发 `C004` 分辨率警告并给出建议宽度约 `1.35` 毫米，同时触发 `S004` 非底色覆盖率 `100.0%` 警告，退出码为 `0`；支持直接 `render` 内联导出 SVG 或 PNG）。
