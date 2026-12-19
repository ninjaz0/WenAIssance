import { page } from "../../app/page";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

const AnalyzePage = await page(() => import("./analyze"), "识纹与解纹");

export default [
  {
    path: "/analyze",
    Component: AnalyzePage,
    nav: { label: "解纹", order: 20 },
  },
] satisfies FeatureRoute[];
