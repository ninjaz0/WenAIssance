import mamian from "../../../data/garments/mamian.json";
import pleated from "../../../data/garments/pleated.json";
import scarf from "../../../data/garments/scarf.json";
import shawl from "../../../data/garments/shawl.json";

export const styles = {
  mamian: { ...mamian, name: "马面裙", zones: "裙门 · 侧褶 · 后裙门 · 侧褶" },
  pleated: { ...pleated, name: "百褶裙", zones: "腰头 · 连褶 · 下摆" },
  scarf: { ...scarf, name: "方巾", zones: "中心 · 地 · 边饰 · 角隅" },
  shawl: { ...shawl, name: "长披肩", zones: "端花 · 地纹 · 边饰" },
};
export type Style = keyof typeof styles;
export const styleIds = Object.keys(styles) as Style[];
export function isStyle(id: string): id is Style {
  return Object.hasOwn(styles, id);
}
