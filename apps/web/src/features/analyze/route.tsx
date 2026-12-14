import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/analyze",
    Component: () => <Placeholder title="识纹与解纹" owner="A" />,
    nav: { label: "识纹与解纹", order: 20 },
  },
] satisfies FeatureRoute[];
