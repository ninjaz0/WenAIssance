import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/workbench/:designId",
    Component: () => <Placeholder title="创纹工作台" owner="B" />,
    nav: { label: "创纹工作台", order: 30, href: "/workbench/demo" },
  },
] satisfies FeatureRoute[];
