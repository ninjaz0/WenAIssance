import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/about",
    Component: () => <Placeholder title="关于与合规" owner="C" />,
    nav: { label: "关于与合规", order: 70 },
  },
] satisfies FeatureRoute[];
