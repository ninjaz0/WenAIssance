import { defineConfig } from "vitest/config";

// 可独立运行的浏览器控件测试，安装与入口见本目录 README。
export default defineConfig({
  test: {
    include: ["apps/web/src/features/workbench/controls.interactions.mjs"],
  },
});
