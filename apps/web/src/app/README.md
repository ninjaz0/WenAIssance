# 设计存储

1. 在仓库根目录运行 `pnpm setup`、`pnpm dev`。功能页从 `../../app/design-store` 导入下列函数，类型从 `@wenaissance/contracts` 导入。
2. 用 `createDesign({ main })` 创建设计，把返回的 `id` 带到下一页。组件用 `useDesign(id)` 订阅只读快照，找不到时返回 `undefined`。
3. 将原子操作生成的纹谱传给 `updateWenpu`，用 `setOutfit` 和 `setRecognition` 写入着纹与识纹结果。先写纹谱槽位再引用它，保存失败会抛错并保留旧快照。
4. 普通设计保存在本机浏览器。`demo` 和 `ds_demo` 共用示例副本，刷新时重置。`exportDesign(id)` 返回独立副本，分享由页面显式发起。
5. 运行 `pnpm exec vitest run apps/web/src/app/design-store.test.tsx` 验证读写和订阅。

# 粒子舞台与换页

1. `shell.tsx` 常驻一块全屏粒子画布（`stage.tsx`、`field/`），换页时不卸载。功能页的背景构图在 `field/frames.ts`，按路径第一段选取。
2. 站内链接的普通左键点击由外壳接管：粒子先起飞，旧页面淡出约 0.28 秒后再换路由。新页面的区块和面板依次展开，样式在 `stage.css`。开启「减少动态效果」时全部跳过。
3. 顶栏在所有页面都固定，导航胶囊居中，窄屏时移到底部。高亮块由 `glide.ts` 按弹簧逐帧摆放，点下去就开始滑，不等换页。
4. 各功能页的深色外观集中在 `skin.css`，控件的通用样式和弹簧曲线（`--spring`、`--spring-bounce`）在 `packages/ui`。
5. 入口页用 `useStageScenes` 把各段位置交给画布，其他页面不需要接入。深色主题的语义色在 `packages/ui/theme.css` 的 `.theme-void`，各页沿用原变量名。
6. 这一版界面和动效是演示稿（demo）。结果页等页面目前只读本机的设计存储和示例数据，后续要接入后端接口，接入时只改数据来源，外观和转场保持不变。
