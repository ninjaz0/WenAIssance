import type { FeatureRoute } from "../../app/shell";
import AnalyzePage from "./analyze";
import "./style.css";

export default [
  {
    path: "/analyze",
    Component: AnalyzePage,
    nav: { label: "解纹", order: 20 },
  },
] satisfies FeatureRoute[];
