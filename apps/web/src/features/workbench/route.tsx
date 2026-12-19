import { page } from "../../app/page";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

const Workbench = await page(() => import("./workbench"), "工作台");

export default [
  {
    path: "/workbench/:designId",
    Component: Workbench,
    nav: { label: "创纹", order: 30, href: "/workbench/demo" },
  },
] satisfies FeatureRoute[];
