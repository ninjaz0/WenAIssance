# 创纹工作台

在仓库根目录运行 `pnpm dev`，打开 `/workbench/demo`。示例仅在当前页面会话中保存，刷新恢复种子。“存为新设计”会把正在编辑的纹谱和来源保存为独立的本机设计，使用新地址可在同一浏览器继续编辑。

## 给 A 的接入说明

解纹页拿到通过校验的 `analysis.wenpu_draft` 后，在“生成纹谱”的点击处理里调用 `createDesign`，成功后用 React Router 跳到 `/workbench/<id>`。主纹谱会自动写入 `wenpus.main`。只传设计编号，避免把草稿塞进 URL 或另写一套存储。创建失败时留在解纹页并显示错误。

```tsx
import { createDesign } from "../../app/design-store";
import { useNavigate } from "react-router";

// 在解纹页组件内，analysis 是当前选中的解纹结果。
const navigate = useNavigate();
function openWorkbench() {
  const main = analysis.wenpu_draft;
  const design = createDesign({
    main,
    source: { image: null, analysis, refs: main.sources },
  });
  navigate(`/workbench/${design.id}`);
}
```

有原图地址时可以将 `source.image` 的 `null` 换成站内资源地址。位图母题的 `href` 请直接给可访问的同源 `/files/…` 路径或图片 data URI。#6 示例中的裸文件名由测试提供配套 PNG，线上需要由视觉服务提供对应的资源地址。

## 编辑和检查

- `/workbench/:designId` 读取主纹谱。`?slot=border` 等参数指向 `design.wenpus` 的键。换槽位或离开工作台会清空当前编辑历史，已保存的纹谱不会丢失。
- 数值和十六进制色值按回车或失焦提交，Esc 放弃。实例中心使用单元内的比例坐标，范围为 `[0, 1)`。宽度用毫米，顺时针旋转用度。生成器参数会更新引用同一母题的所有实例。
- 切到卍字时写入 `{ "style": "linked", "arm": 25, "stroke": 8 }`。未写形制的旧稿仍按回折绘制。切换形制时臂长恢复为该形制的默认值，笔宽、旋向和图层保持不变。需要连续铺排时请按[形制表](../../../../../docs/wenpu-spec.md#22-母题与用色)设置对称群、带心、中心和宽度。
- 如意云头可选三瓣双卷或垂云横襕。中瓣高度和肩部笔宽以云头本体宽度的百分之一为单位，横襕两侧的接弧不计入本体宽度。用三瓣双卷排[四合如意](../../../../../packages/wenpu/README.md#四合如意)时，40 毫米正方形单元推荐宽度 17 毫米。
- 每次编辑用 `applyOps` 追加一条操作和 `human` 记录，随后调用 `updateWenpu`。撤销和重做恢复包含溯源的完整快照，最近 50 步可撤销。可使用 Ctrl / ⌘ + Z 和 Ctrl / ⌘ + Shift + Z。
- 图层眼睛按钮通过 `set_layer` 设置不透明度。隐藏时为 0，同一会话再次显示时恢复之前的不透明度。缺少原值时恢复为 1。
- 画布从 `renderRegion` 的 2×2 花回连续平铺。拖动、滚轮、缩放按钮和辅助线只影响视口。聚焦画布后也可用方向键、加减号和 Home。点诊断定位，Esc 取消高亮。
- 检查器使用契约里的 `error`、`warning`、`hint`。超过 50 个源实例时交给 Web Worker 检查，期间显示“正在检查…”。旧快照的结果会被丢弃。没有 Worker 的环境回退到同步检查。

## 复现测试

`pnpm check` 会运行路由、原子操作、持久化、撤销重做、检查器、生成器和无缝平铺测试，也会在 jsdom 中运行 Testing Library 控件测试。可在根目录单独运行工作台测试。

```sh
pnpm exec vitest run apps/web/src/features/workbench/
```

`fixtures/` 只保留 `a/contract-analysis` 的 `32712ef` 中 `contracts/fixtures/analysis/met-69767.json` 的 `wenpu_draft` 和原配的 `met-69767-cell.png`。它们是 A 手填的联调占位示例，不能视为真实文物分析。测试按每毫米 4 像素渲染，检查四个 280 × 200 区域的像素一致且无透明接缝。

TODO：#6 合入后，测试直接读取 `contracts/fixtures/analysis/met-69767.json` 的 `wenpu_draft` 和同目录的 `met-69767-cell.png`，删除工作台 `fixtures/` 下的两份副本。

## 在浏览器测量预览更新

用 `pnpm dev` 打开 `/workbench/demo`，保持标签页在前台。在控制台执行以下代码。脚本新建临时设计，结束时返回示例并清理临时记录。

```js
const { measure } = await import("/src/features/workbench/measure.mjs");
await measure(250);
await measure(500);
await measure(500, "p4m");
```

花回为 80 × 80 毫米，一格内交替排列团花和回纹。脚本交替切换墨色及 `p1` 和目标群，默认目标为 `p2`。每类操作预热 4 次、计时 20 次，返回毫秒数的 P50、P95、最大值和低于 100 毫秒的样本数。计时从控件事件开始，覆盖存储、React 更新、新背景 SVG 解码，结束于解码后的下一次动画帧回调。该口径衡量浏览器准备好绘制预览的时间，不包含显示器延迟，也不等待后台诊断结束。
