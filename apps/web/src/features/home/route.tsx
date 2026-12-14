import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/",
    Component: () => <Placeholder title="入口" owner="B" />,
    nav: { label: "入口", order: 10 },
  },
] satisfies FeatureRoute[];
