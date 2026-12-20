import { page } from "../../app/page";
import type { FeatureRoute } from "../../app/shell";
import "./style.css";

const GarmentPage = await page(() => import("./garment"), "着纹");

export default [
  {
    path: "/garment/:designId",
    Component: GarmentPage,
    nav: { label: "着纹", order: 40, href: "/garment/demo" },
  },
] satisfies FeatureRoute[];
