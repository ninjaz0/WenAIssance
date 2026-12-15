import { lazy, Suspense } from "react";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

// 外壳会提前收集所有路由。浏览器进入工作台才下载引擎，服务端静态渲染要等组件就绪。
const Workbench = import.meta.env.SSR
  ? (await import("./workbench")).default
  : lazy(() => import("./workbench"));

export default [
  {
    path: "/workbench/:designId",
    Component: () => (
      <Suspense fallback={<p role="status">正在载入工作台…</p>}>
        <Workbench />
      </Suspense>
    ),
    nav: { label: "创纹工作台", order: 30, href: "/workbench/demo" },
  },
] satisfies FeatureRoute[];
