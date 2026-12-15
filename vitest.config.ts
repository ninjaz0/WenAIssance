import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// C 迁移着纹与设计卡测试的导入后，与 tsconfig 的 rootDirs 一同移除。
export default defineConfig({
  test: {
    alias: [
      {
        find: /^(?:\.\.\/)+docs\/contract-drafts(?=\/)/,
        replacement: resolve(import.meta.dirname, "contracts"),
      },
    ],
  },
});
