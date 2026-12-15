// 数字预览的艺术参数，依次控制纱线密度、粗糙度、丝光强度和提花反光。
export const materials = {
  silk: { name: "真丝", description: "细密柔光", values: [1, 0.34, 0.14, 0] },
  linen: {
    name: "棉麻",
    description: "粗纱哑光",
    values: [0.58, 0.92, 0.015, 0],
  },
  brocade: {
    name: "织锦",
    description: "纹样浮光",
    values: [0.8, 0.54, 0.07, 0.34],
  },
  satin: {
    name: "缎面",
    description: "亮泽流光",
    values: [1.26, 0.15, 0.32, 0],
  },
};
export type Material = keyof typeof materials;
export const materialIds = Object.keys(materials) as Material[];
export function isMaterial(value: unknown): value is Material {
  return typeof value === "string" && Object.hasOwn(materials, value);
}
