import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/garment/:designId",
    Component: () => <Placeholder title="着纹" owner="C" />,
    nav: { label: "着纹", order: 40, href: "/garment/demo" },
  },
] satisfies FeatureRoute[];
