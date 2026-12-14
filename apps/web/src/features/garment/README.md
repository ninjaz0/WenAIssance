# 着纹

马面裙和方巾的着纹工作台，路由 `/garment/:designId`。设计存储接入前只有 `demo`。

1. 在仓库根目录执行 `pnpm setup`，再执行 `pnpm dev`。
2. 打开终端提示的地址，进入 `/garment/demo`，切换模板、配色、纹谱来源和尺寸。
3. 几何、S005 和契约往返的测试在 `packages/garment/src`，随 `pnpm check` 运行。

联调与浏览器测试见[着纹、设计卡与本机分享](../../../../../docs/c-preview.md)。
