# 设计存储

1. 在仓库根目录运行 `pnpm setup`、`pnpm dev`。功能页从 `../../app/design-store` 导入下列函数，类型从 `@wenaissance/contracts` 导入。
2. 用 `createDesign({ main })` 创建设计，把返回的 `id` 带到下一页。组件用 `useDesign(id)` 订阅只读快照，找不到时返回 `undefined`。
3. 将原子操作生成的纹谱传给 `updateWenpu`，用 `setOutfit` 和 `setRecognition` 写入着纹与识纹结果。先写纹谱槽位再引用它，保存失败会抛错并保留旧快照。
4. 普通设计保存在本机浏览器。`demo` 和 `ds_demo` 共用示例副本，刷新时重置。`exportDesign(id)` 返回独立副本，分享由页面显式发起。
5. 运行 `pnpm exec vitest run apps/web/src/app/design-store.test.tsx` 验证读写和订阅。
