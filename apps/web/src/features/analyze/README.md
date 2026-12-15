# 识纹与解纹页

负责人 A。路由 `/analyze`。

## 流程

1. 选择图片或拍照。上传前用画布按 EXIF 摆正，长边缩到 3000 像素以内，转 JPEG（`api.ts` 的 `prepare`）。
2. 框选：整图、矩形（拖框）、四点（拖四个角点，斜拍会被拉正）。坐标是上传图像素，顺序左上、右上、右下、左下。
3. `POST /api/analyze`，结果先过 analysis 契约再显示。
4. 结果页：工作图叠当前候选的晶格线，可切换候选（`POST /api/analyze/{id}/choose`），看循环单元、证据图和配色。
5. 生成纹谱：`createDesign` 存入设计存储，跳到 `/workbench/<设计编号>`。失败时留在本页显示原因。

服务设置了 `ACCESS_CODE` 时，返回 401 会弹出访问码输入框，带上 `X-Access-Code` 重试。

## 文件

- `analyze.tsx` 页面状态
- `frame.tsx` 框选编辑器
- `result.tsx` 解纹结果
- `api.ts` 接口调用和上传前处理
- `geometry.ts` 纯几何计算
