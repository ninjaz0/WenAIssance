import { Placeholder } from "../../app/placeholder";
import type { FeatureRoute } from "../../app/shell";
export default [
  {
    path: "/card/:designId",
    Component: () => <Placeholder title="设计卡" owner="C" />,
    nav: { label: "设计卡", order: 50, href: "/card/demo" },
  },
  {
    path: "/s/:shareId",
    Component: () => <Placeholder title="只读分享页" owner="C" />,
    nav: { label: "只读分享页", order: 60, href: "/s/demo" },
  },
] satisfies FeatureRoute[];
