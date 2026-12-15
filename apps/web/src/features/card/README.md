# 设计卡与只读分享页

路由 `/card/:designId` 和 `/s/:shareId`。`demo` 是固定示例，其余编号从 `/api/designs/{id}` 读取，按契约字段回读。排布不了或未通过纹谱检查的设计会说明原因，后者不能下载。

1. 在仓库根目录执行 `pnpm setup`，再执行 `pnpm dev`。
2. 另开终端运行 `uv run scripts/e2e-preview.py --serve`，提供本机设计接口。
3. 在着纹页点「生成设计卡」，下载 PNG 或「保存并生成只读链接」，打开返回的链接。

详见[着纹、设计卡与本机分享](../../../../../docs/c-preview.md)。
