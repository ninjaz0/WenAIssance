import { page } from "../../app/page";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

const Result = await page(() => import("./result"), "结果");

export default [
  {
    path: "/result/:designId",
    Component: Result,
    nav: { label: "结果", order: 50, href: "/result/demo" },
  },
] satisfies FeatureRoute[];
