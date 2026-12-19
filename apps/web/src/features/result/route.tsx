import { lazy, Suspense } from "react";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

// 和工作台一样，进入结果页才下载纹谱引擎。
const Result = import.meta.env.SSR
  ? (await import("./result")).default
  : lazy(() => import("./result"));

export default [
  {
    path: "/result/:designId",
    Component: () => (
      <Suspense fallback={<p role="status">正在载入结果…</p>}>
        <Result />
      </Suspense>
    ),
    nav: { label: "结果", order: 50, href: "/result/demo" },
  },
] satisfies FeatureRoute[];
