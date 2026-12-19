import { page } from "../../app/page";
import type { FeatureRoute } from "../../app/shell";

const CardRoute = await page(() => import("./card"), "设计卡");

export default [
  { path: "/card/:designId", Component: CardRoute },
  { path: "/s/:shareId", Component: CardRoute },
] satisfies FeatureRoute[];
